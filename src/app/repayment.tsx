import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { insertRepayment, LoanOverpaidError } from '../db/repository';
import { loanState, validateRepayment, type RepaymentDraft, type RepaymentError } from '../domain/loans';
import { amountToInput, currencySymbol, parseAmount } from '../domain/money';
import { useApp } from '../state/AppProvider';
import { AmountLine } from '../ui/loans';
import { Button, Card, Chip, ChipRow, ErrorText, Field, Input, Screen } from '../ui/components';
import { DateField } from '../ui/pickers';
import { space } from '../ui/theme';

/** Records a partial (or final) repayment of a loan; the amount left is recalculated. */
export default function Repayment() {
  const { t, lang, today, loans, loanRepayments, money, mutate } = useApp();
  const router = useRouter();
  const { loanId } = useLocalSearchParams<{ loanId: string }>();
  const loan = loans.find((l) => l.id === Number(loanId));

  const [amount, setAmount] = useState('');
  const [date, setDate] = useState(today);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!loan) {
    return (
      <Screen back title={t.loans.title}>
        {null}
      </Screen>
    );
  }
  const state = loanState(loan, loanRepayments, today);
  const remaining = money.format(state.remaining, loan.currency);
  const message = (e: RepaymentError) => (e === 'exceedsRemaining' ? t.loans.errors.exceedsRemaining(remaining) : t.loans.errors[e]);

  const save = async () => {
    const draft: RepaymentDraft = { loanId: loan.id, amount: parseAmount(amount, loan.currency, lang) ?? 0, date, note };
    const problem = validateRepayment(draft, loan, state.remaining);
    if (problem) return setError(message(problem));
    setSaving(true);
    try {
      await mutate((db) => insertRepayment(db, draft));
      router.back();
    } catch (e) {
      setSaving(false);
      if (!(e instanceof LoanOverpaidError)) console.warn('[arivo] repayment not saved', e);
      setError(e instanceof LoanOverpaidError ? message('exceedsRemaining') : t.common.unexpected);
    }
  };

  return (
    <Screen back title={t.loans.repaymentTitle(loan.borrower)}>
      <Card style={{ marginBottom: space.lg, gap: space.sm }}>
        <AmountLine label={t.loans.totalDue} value={state.totalDue} />
        <AmountLine label={t.loans.repaid} value={state.repaid} />
        <AmountLine label={t.loans.remaining} value={state.remaining} strong />
      </Card>
      <Field label={t.loans.amount} hint={t.loans.remainingHint(remaining)}>
        <Input
          large
          value={amount}
          onChangeText={setAmount}
          keyboardType="number-pad"
          placeholder="0"
          suffix={currencySymbol(loan.currency)}
          autoFocus
        />
        <ChipRow>
          <Chip label={t.loans.payAll} onPress={() => setAmount(amountToInput(state.remaining, loan.currency, lang))} />
        </ChipRow>
      </Field>
      <Field label={t.loans.date}>
        <DateField value={date} onChange={(d) => d && setDate(d)} />
      </Field>
      <Field label={`${t.loans.note} (${t.common.optional})`}>
        <Input value={note} onChangeText={setNote} maxLength={200} />
      </Field>
      <ErrorText>{error}</ErrorText>
      <Button label={t.common.save} icon="checkmark" onPress={save} loading={saving} />
    </Screen>
  );
}
