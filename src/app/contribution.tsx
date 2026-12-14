import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { GoalOverdrawnError, insertContribution } from '../db/repository';
import { goalState, validateContribution, type ContributionDraft, type ContributionError } from '../domain/goals';
import { amountToInput, currencySymbol, parseAmount } from '../domain/money';
import { useApp } from '../state/AppProvider';
import { Button, Card, Chip, ChipRow, ErrorText, Field, Input, Screen } from '../ui/components';
import { GoalLine } from '../ui/goals';
import { DateField } from '../ui/pickers';
import { space } from '../ui/theme';

/** Sets money aside for a goal, or takes some back (mode=withdraw). No account balance moves. */
export default function Contribution() {
  const { t, lang, today, goals, goalContributions, money, mutate } = useApp();
  const router = useRouter();
  const { goalId, mode } = useLocalSearchParams<{ goalId: string; mode?: string }>();
  const goal = goals.find((g) => g.id === Number(goalId));
  const withdraw = mode === 'withdraw';

  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!goal) {
    return (
      <Screen back title={t.goals.title}>
        {null}
      </Screen>
    );
  }
  const s = goalState(goal, goalContributions, today);
  const fmt = (n: number) => money.format(n, goal.currency);
  const message = (e: ContributionError) => (e === 'exceedsSaved' ? t.goals.errors.exceedsSaved(fmt(s.saved)) : t.goals.errors[e]);
  const fill = (n: number) => setAmount(amountToInput(n, goal.currency, lang));

  const save = async () => {
    const value = parseAmount(amount, goal.currency, lang) ?? 0;
    const draft: ContributionDraft = { goalId: goal.id, amount: withdraw ? -value : value, date, note };
    const problem = validateContribution(draft, goal, s.saved);
    if (problem) return setError(message(problem));
    setSaving(true);
    try {
      await mutate((db) => insertContribution(db, draft));
      router.back();
    } catch (e) {
      setSaving(false);
      if (!(e instanceof GoalOverdrawnError)) console.warn('[arivo] contribution not saved', e);
      setError(e instanceof GoalOverdrawnError ? message('exceedsSaved') : t.common.unexpected);
    }
  };

  return (
    <Screen back title={withdraw ? t.goals.withdrawTitle(goal.name) : t.goals.depositTitle(goal.name)}>
      <Card style={{ marginBottom: space.lg, gap: space.sm }}>
        <GoalLine label={t.goals.target} value={goal.targetAmount} />
        <GoalLine label={t.goals.saved} value={s.saved} />
        <GoalLine label={t.goals.remaining} value={s.remaining} strong />
      </Card>
      <Field label={t.goals.amount} hint={withdraw ? t.goals.savedHint(fmt(s.saved)) : undefined}>
        <Input
          large
          value={amount}
          onChangeText={setAmount}
          keyboardType="number-pad"
          placeholder="0"
          suffix={currencySymbol(goal.currency)}
          autoFocus
        />
        <ChipRow>
          {withdraw ? (
            <Chip label={t.goals.chipAll} onPress={() => fill(s.saved)} />
          ) : s.remaining > 0 ? (
            <>
              {s.status !== 'overdue' ? <Chip label={t.goals.chipToday(fmt(s.requiredDaily))} onPress={() => fill(s.requiredDaily)} /> : null}
              {s.status !== 'overdue' ? (
                <Chip label={t.goals.chipMonth(fmt(Math.min(s.requiredMonthly, s.remaining)))} onPress={() => fill(Math.min(s.requiredMonthly, s.remaining))} />
              ) : null}
              <Chip label={t.goals.chipRest} onPress={() => fill(s.remaining)} />
            </>
          ) : null}
        </ChipRow>
      </Field>
      <Field label={t.goals.date}>
        <DateField value={date} onChange={(d) => d && setDate(d)} />
      </Field>
      <Field label={`${t.goals.note} (${t.common.optional})`}>
        <Input value={note} onChangeText={setNote} maxLength={200} />
      </Field>
      <ErrorText>{error}</ErrorText>
      <Button label={t.common.save} icon="checkmark" onPress={save} loading={saving} />
    </Screen>
  );
}
