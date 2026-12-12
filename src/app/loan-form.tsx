import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { deleteLoan, insertLoan, LoanOverpaidError, updateLoan } from '../db/repository';
import { amountToInput, currencySymbol, parseAmount } from '../domain/money';
import { loanInterest, loanState, parseRate, validateLoan, type LoanDraft, type LoanError } from '../domain/loans';
import { useApp } from '../state/AppProvider';
import { AppText, Button, ErrorText, Field, Input, Screen } from '../ui/components';
import { DateField } from '../ui/pickers';
import { space } from '../ui/theme';
import { alert } from '../ui/alert';

/** Loans are in Ariary. */
const CURRENCY = 'MGA';

export default function LoanForm() {
  const { t, lang, today, loans, loanRepayments, money, mutate } = useApp();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const existing = id ? loans.find((l) => l.id === Number(id)) : undefined;
  const alreadyRepaid = existing ? loanState(existing, loanRepayments, today).repaid : 0;

  const [borrower, setBorrower] = useState(existing?.borrower ?? '');
  const [principal, setPrincipal] = useState(existing ? amountToInput(existing.principal, CURRENCY, lang) : '');
  const [rate, setRate] = useState(existing ? String(existing.interestRate).replace('.', lang === 'fr' ? ',' : '.') : '');
  const [startDate, setStartDate] = useState(existing?.startDate ?? today);
  const [dueDate, setDueDate] = useState<string | null>(existing?.dueDate ?? null);
  const [note, setNote] = useState(existing?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const principalValue = parseAmount(principal, CURRENCY, lang) ?? 0;
  const rateValue = parseRate(rate);
  const interest = rateValue == null ? 0 : loanInterest(principalValue, rateValue);

  const message = (e: LoanError) =>
    e === 'belowRepaid' ? t.loans.errors.belowRepaid(money.format(alreadyRepaid, CURRENCY)) : t.loans.errors[e];

  const save = async () => {
    const draft: LoanDraft = {
      borrower,
      principal: principalValue,
      interestRate: rateValue ?? Number.NaN,
      currency: CURRENCY,
      startDate,
      dueDate,
      note,
    };
    const problem = validateLoan(draft, alreadyRepaid);
    if (problem) return setError(message(problem));
    setSaving(true);
    try {
      await mutate((db) => (existing ? updateLoan(db, existing.id, draft) : insertLoan(db, draft)));
      router.back();
    } catch (e) {
      setSaving(false);
      if (!(e instanceof LoanOverpaidError)) console.warn('[arivo] loan not saved', e);
      setError(e instanceof LoanOverpaidError ? message('belowRepaid') : t.common.unexpected);
    }
  };

  const remove = () => {
    if (!existing) return;
    alert(t.common.delete, t.loans.deleteConfirm, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.common.delete,
        style: 'destructive',
        onPress: async () => {
          await mutate((db) => deleteLoan(db, existing.id));
          router.dismissTo('/loans');
        },
      },
    ]);
  };

  return (
    <Screen back title={existing ? t.loans.edit : t.loans.new}>
      <Field label={t.loans.borrower}>
        <Input value={borrower} onChangeText={setBorrower} placeholder={t.loans.borrowerPlaceholder} maxLength={60} autoFocus={!existing} />
      </Field>
      <Field label={t.loans.principal}>
        <Input
          large
          value={principal}
          onChangeText={setPrincipal}
          keyboardType="number-pad"
          placeholder="0"
          suffix={currencySymbol(CURRENCY)}
        />
      </Field>
      <Field
        label={t.loans.rate}
        hint={
          principalValue > 0 && rateValue != null
            ? t.loans.rateHint(money.format(interest, CURRENCY), money.format(principalValue + interest, CURRENCY))
            : undefined
        }
      >
        <Input value={rate} onChangeText={setRate} keyboardType="decimal-pad" placeholder="0" suffix="%" />
      </Field>
      <Field label={t.loans.startDate}>
        <DateField value={startDate} onChange={(d) => d && setStartDate(d)} />
      </Field>
      <Field label={`${t.loans.dueDate} (${t.common.optional})`}>
        <DateField value={dueDate} onChange={setDueDate} allowClear clearLabel={t.loans.noDueDate} />
      </Field>
      <Field label={`${t.loans.note} (${t.common.optional})`}>
        <Input value={note} onChangeText={setNote} placeholder={t.loans.notePlaceholder} maxLength={200} />
      </Field>
      {existing && alreadyRepaid > 0 ? (
        <AppText variant="caption" muted style={{ marginBottom: space.md }}>
          {t.loans.repaid} : {money.format(alreadyRepaid, CURRENCY)}
        </AppText>
      ) : null}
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
