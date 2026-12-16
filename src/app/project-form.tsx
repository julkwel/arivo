import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { deleteProject, insertProject, updateProject } from '../db/repository';
import { addMonths, endOfMonth } from '../domain/dates';
import { amountToInput, currencySymbol, minorFactor, parseAmount } from '../domain/money';
import { projectState, validateProject, type ProjectDraft } from '../domain/projects';
import { useApp } from '../state/AppProvider';
import { Button, ErrorText, Field, Input, Screen } from '../ui/components';
import { DateField } from '../ui/pickers';
import { space } from '../ui/theme';
import { alert } from '../ui/alert';

export default function ProjectForm() {
  const { t, lang, today, projects, transactions, accounts, fx, prefs, money, mutate } = useApp();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const existing = id ? projects.find((p) => p.id === Number(id)) : undefined;
  // A project keeps the main currency of its creation.
  const currency = existing?.currency ?? prefs.currency;

  const [name, setName] = useState(existing?.name ?? '');
  const [startDate, setStartDate] = useState(existing?.startDate ?? today);
  const [endDate, setEndDate] = useState<string | null>(existing?.endDate ?? null);
  const [budget, setBudget] = useState(existing?.budget != null ? amountToInput(existing.budget, currency, lang) : '');
  const [note, setNote] = useState(existing?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const draft: ProjectDraft = {
    name,
    startDate,
    endDate,
    // Typed but unreadable: refused by validateProject instead of silently dropped.
    budget: budget.trim() ? (parseAmount(budget, currency, lang) ?? -1) : null,
    currency,
    note,
    archived: existing?.archived ?? false,
  };

  const save = async () => {
    const problem = validateProject(draft);
    if (problem) return setError(t.projects.errors[problem]);
    setSaving(true);
    try {
      await mutate((db) => (existing ? updateProject(db, existing.id, draft) : insertProject(db, draft)));
      router.back();
    } catch (e) {
      setSaving(false);
      console.warn('[arivo] project not saved', e);
      setError(t.common.unexpected);
    }
  };

  const state = existing ? projectState(existing, transactions, accounts, today, fx) : null;
  const remove = (withExpenses: boolean) => {
    if (!existing || !state) return;
    const message = withExpenses
      ? t.projects.deleteAllConfirm(state.count, money.format(state.spent, existing.currency))
      : t.projects.deleteKeepConfirm(state.count);
    alert(t.common.delete, message, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.common.delete,
        style: 'destructive',
        onPress: async () => {
          await mutate((db) => deleteProject(db, existing.id, { withExpenses }));
          router.dismissTo('/projects');
        },
      },
    ]);
  };

  return (
    <Screen back title={existing ? t.projects.edit : t.projects.new}>
      <Field label={t.projects.name}>
        <Input value={name} onChangeText={setName} placeholder={t.projects.namePlaceholder} maxLength={60} autoFocus={!existing} />
      </Field>
      <Field label={t.projects.startDate}>
        <DateField value={startDate} onChange={(d) => d && setStartDate(d)} />
      </Field>
      <Field label={`${t.projects.endDate} (${t.common.optional})`}>
        <DateField
          value={endDate}
          onChange={setEndDate}
          allowClear
          clearLabel={t.projects.noEnd}
          presets={[6, 12].map((n) => ({ label: t.projects.inMonths(n), date: endOfMonth(addMonths(startDate, n)) }))}
        />
      </Field>
      <Field label={`${t.projects.budget} (${t.common.optional})`} hint={t.projects.budgetHint(currency)}>
        <Input value={budget} onChangeText={setBudget} keyboardType={minorFactor(currency) > 1 ? 'decimal-pad' : 'number-pad'}
          placeholder="0"
          suffix={currencySymbol(currency)}
         />
      </Field>
      <Field label={`${t.projects.note} (${t.common.optional})`}>
        <Input value={note} onChangeText={setNote} placeholder={t.projects.notePlaceholder} maxLength={200} />
      </Field>
      <ErrorText>{error}</ErrorText>
      <Button label={t.common.save} onPress={save} loading={saving} />
      {existing && state ? (
        <View style={{ marginTop: space.md, gap: space.md }}>
          <Button label={t.projects.deleteKeep} kind="danger" icon="trash-outline" onPress={() => remove(false)} />
          {state.count > 0 ? <Button label={t.projects.deleteAll(state.count)} kind="danger" icon="trash-outline" onPress={() => remove(true)} /> : null}
        </View>
      ) : null}
    </Screen>
  );
}
