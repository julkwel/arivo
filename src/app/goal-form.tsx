import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { deleteGoal, insertGoal, updateGoal } from '../db/repository';
import { addMonths, endOfMonth } from '../domain/dates';
import { goalState, validateGoal, type GoalDraft } from '../domain/goals';
import { amountToInput, currencySymbol, parseAmount } from '../domain/money';
import { useApp } from '../state/AppProvider';
import { AppText, Button, ErrorText, Field, Input, Screen } from '../ui/components';
import { AccountPicker, DateField } from '../ui/pickers';
import { space } from '../ui/theme';
import { alert } from '../ui/alert';

/** Goals are in Ariary. */
const CURRENCY = 'MGA';

export default function GoalForm() {
  const { t, lang, today, goals, accounts, money, mutate } = useApp();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const existing = id ? goals.find((g) => g.id === Number(id)) : undefined;

  const [name, setName] = useState(existing?.name ?? '');
  const [target, setTarget] = useState(existing ? amountToInput(existing.targetAmount, CURRENCY, lang) : '');
  const [startDate, setStartDate] = useState(existing?.startDate ?? today);
  const [targetDate, setTargetDate] = useState<string | null>(existing?.targetDate ?? null);
  const [accountId, setAccountId] = useState<number | null>(existing?.accountId ?? null);
  const [note, setNote] = useState(existing?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const draft: GoalDraft = {
    name,
    targetAmount: parseAmount(target, CURRENCY, lang) ?? 0,
    currency: CURRENCY,
    startDate,
    targetDate: targetDate ?? '',
    accountId,
    note,
    archived: existing?.archived ?? false,
  };
  const problem = validateGoal(draft);
  // Planned pace, shown while typing.
  const preview = !problem ? goalState({ ...draft, id: 0, createdAt: '' }, [], startDate) : null;

  const save = async () => {
    if (problem) return setError(t.goals.errors[problem]);
    setSaving(true);
    try {
      await mutate((db) => (existing ? updateGoal(db, existing.id, draft) : insertGoal(db, draft)));
      router.back();
    } catch (e) {
      setSaving(false);
      console.warn('[arivo] goal not saved', e);
      setError(t.common.unexpected);
    }
  };

  const remove = () => {
    if (!existing) return;
    alert(t.common.delete, t.goals.deleteConfirm, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.common.delete,
        style: 'destructive',
        onPress: async () => {
          await mutate((db) => deleteGoal(db, existing.id));
          router.dismissTo('/goals');
        },
      },
    ]);
  };

  return (
    <Screen back title={existing ? t.goals.edit : t.goals.new}>
      <Field label={t.goals.name}>
        <Input value={name} onChangeText={setName} placeholder={t.goals.namePlaceholder} maxLength={60} autoFocus={!existing} />
      </Field>
      <Field label={t.goals.target} hint={t.goals.onlyAriary}>
        <Input large value={target} onChangeText={setTarget} keyboardType="number-pad" placeholder="0" suffix={currencySymbol(CURRENCY)} />
      </Field>
      <Field label={t.goals.targetDate}>
        <DateField
          value={targetDate}
          onChange={setTargetDate}
          presets={[3, 6, 12].map((n) => ({ label: t.goals.inMonths(n), date: endOfMonth(addMonths(startDate, n)) }))}
        />
      </Field>
      <Field label={t.goals.startDate}>
        <DateField value={startDate} onChange={(d) => d && setStartDate(d)} />
      </Field>
      {preview ? (
        <AppText variant="bodyStrong" style={{ marginBottom: space.lg }}>
          {t.goals.preview(money.format(preview.plannedMonthly, CURRENCY), money.format(preview.plannedDaily, CURRENCY))}
        </AppText>
      ) : null}
      <Field label={`${t.goals.account} (${t.common.optional})`}>
        <AccountPicker
          accounts={accounts.filter((a) => !a.archived || a.id === accountId)}
          value={accountId}
          onChange={setAccountId}
          allowNone
          noneLabel={t.goals.noAccount}
        />
      </Field>
      <Field label={`${t.goals.note} (${t.common.optional})`}>
        <Input value={note} onChangeText={setNote} placeholder={t.goals.notePlaceholder} maxLength={200} />
      </Field>
      <ErrorText>{error}</ErrorText>
      <Button label={t.common.save} onPress={save} loading={saving} />
      {existing ? (
        <View style={{ marginTop: space.md }}>
          <Button label={t.common.delete} kind="danger" icon="trash-outline" onPress={remove} />
        </View>
      ) : null}
    </Screen>
  );
}
