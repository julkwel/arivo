import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { deleteCredit, insertCredit, updateCredit } from '../db/repository';
import { addMonths } from '../domain/dates';
import {
  deferralMonths,
  paymentCount,
  realRate,
  suggestedPenalty,
  validateCredit,
  type CreditDraft,
  type CreditError,
} from '../domain/credit';
import { parseRate } from '../domain/loans';
import { amountToInput, currencySymbol, parseAmount } from '../domain/money';
import { useApp } from '../state/AppProvider';
import { Button, Card, ErrorText, Field, Input, Screen, SwitchRow } from '../ui/components';
import { usePercent } from '../ui/credits';
import { DateField } from '../ui/pickers';
import { space } from '../ui/theme';
import { alert } from '../ui/alert';

/** Credits are in Ariary, like loans. */
const CURRENCY = 'MGA';

export default function CreditForm() {
  const { t, lang, today, credits, money, mutate } = useApp();
  const router = useRouter();
  const percent = usePercent();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const existing = id ? credits.find((c) => c.id === Number(id)) : undefined;
  const amountInput = (v: number | null | undefined) => (v == null ? '' : amountToInput(v, CURRENCY, lang));
  const rateInput = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', lang === 'fr' ? ',' : '.'));

  const [bank, setBank] = useState(existing?.bank ?? '');
  const [principal, setPrincipal] = useState(amountInput(existing?.principal));
  const [payment, setPayment] = useState(amountInput(existing?.monthlyPayment));
  const [disbursement, setDisbursement] = useState(existing?.disbursementDate ?? today);
  const [first, setFirst] = useState(existing?.firstPaymentDate ?? addMonths(today, 1));
  const [last, setLast] = useState(existing?.lastPaymentDate ?? addMonths(today, 12));
  const [rate, setRate] = useState(rateInput(existing?.annualRate));
  const [capitalized, setCapitalized] = useState(existing?.deferralCapitalized ?? true);
  const [bankRemaining, setBankRemaining] = useState(amountInput(existing?.bankRemaining));
  const [bankDate, setBankDate] = useState(existing?.bankRemainingDate ?? today);
  // Unknown penalty: the bank's usual one is proposed until the user types their own.
  const [penalty, setPenalty] = useState(rateInput(existing?.prepaymentPenalty ?? suggestedPenalty(existing?.bank ?? '')));
  const [penaltyTyped, setPenaltyTyped] = useState(existing?.prepaymentPenalty != null);
  const [note, setNote] = useState(existing?.note ?? '');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const principalValue = parseAmount(principal, CURRENCY, lang) ?? 0;
  const paymentValue = parseAmount(payment, CURRENCY, lang) ?? 0;
  const n = last >= first ? paymentCount(first, last) : 0;
  const deferral = deferralMonths(disbursement, first);
  const preview = n > 0 ? realRate(principalValue, paymentValue, n, deferral, capitalized) : null;
  const suggested = suggestedPenalty(bank);
  const changeBank = (value: string) => {
    setBank(value);
    if (!penaltyTyped) setPenalty(rateInput(suggestedPenalty(value)));
  };

  const draft = (): CreditDraft => {
    const typedRate = rate.trim() ? parseRate(rate) : null;
    const typedRemaining = bankRemaining.trim() ? parseAmount(bankRemaining, CURRENCY, lang) : null;
    const typedPenalty = penalty.trim() ? parseRate(penalty) : null;
    return {
      bank,
      principal: principalValue,
      currency: CURRENCY,
      disbursementDate: disbursement,
      firstPaymentDate: first,
      lastPaymentDate: last,
      monthlyPayment: paymentValue,
      annualRate: rate.trim() && typedRate == null ? Number.NaN : typedRate,
      deferralCapitalized: capitalized,
      bankRemaining: bankRemaining.trim() && typedRemaining == null ? -1 : typedRemaining,
      bankRemainingDate: bankRemaining.trim() ? bankDate : null,
      prepaymentPenalty: penalty.trim() && typedPenalty == null ? Number.NaN : typedPenalty,
      recurringId: existing?.recurringId ?? null,
      note,
    };
  };

  const save = async () => {
    const d = draft();
    const problem: CreditError | null = validateCredit(d);
    if (problem) return setError(t.credits.errors[problem]);
    setSaving(true);
    try {
      await mutate((db) => (existing ? updateCredit(db, existing.id, d) : insertCredit(db, d)));
      router.back();
    } catch (e) {
      setSaving(false);
      console.warn('[arivo] credit not saved', e);
      setError(t.common.unexpected);
    }
  };

  const remove = () => {
    if (!existing) return;
    alert(t.common.delete, t.credits.deleteConfirm, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.common.delete,
        style: 'destructive',
        onPress: async () => {
          await mutate((db) => deleteCredit(db, existing.id));
          router.dismissTo('/credits');
        },
      },
    ]);
  };

  const amountField = (value: string, onChange: (v: string) => void, large = false) => (
    <Input large={large} value={value} onChangeText={onChange} keyboardType="number-pad" placeholder="0" suffix={currencySymbol(CURRENCY)} />
  );

  return (
    <Screen back title={existing ? t.credits.edit : t.credits.new}>
      <Field label={t.credits.bank}>
        <Input value={bank} onChangeText={changeBank} placeholder={t.credits.bankPlaceholder} maxLength={60} autoFocus={!existing} />
      </Field>
      <Field label={t.credits.principal}>{amountField(principal, setPrincipal, true)}</Field>
      <Field label={t.credits.disbursementDate}>
        <DateField value={disbursement} onChange={(d) => d && setDisbursement(d)} presets={[]} />
      </Field>
      <Field label={t.credits.firstPaymentDate}>
        <DateField value={first} onChange={(d) => d && setFirst(d)} presets={[]} />
      </Field>
      <Field label={t.credits.lastPaymentDate} hint={n > 0 ? t.credits.payments(n) : undefined}>
        <DateField value={last} onChange={(d) => d && setLast(d)} presets={[]} />
      </Field>
      <Field
        label={t.credits.monthlyPayment}
        hint={preview ? `${t.credits.realRate} : ${percent(preview.annual)} · ${t.credits.apr} : ${percent(preview.apr)}` : undefined}
      >
        {amountField(payment, setPayment)}
      </Field>
      {deferral > 0 ? (
        <Card style={{ paddingVertical: space.xs, marginBottom: space.lg }}>
          <SwitchRow
            label={t.credits.deferralCapitalized}
            hint={t.credits.deferralHint(money.number(deferral, Number.isInteger(deferral) ? 0 : 1))}
            value={capitalized}
            onChange={setCapitalized}
          />
        </Card>
      ) : null}
      <Field label={`${t.credits.annualRate} (${t.common.optional})`} hint={t.credits.annualRateHint}>
        <Input value={rate} onChangeText={setRate} keyboardType="decimal-pad" placeholder="—" suffix="%" />
      </Field>
      <Field label={`${t.credits.bankRemaining} (${t.common.optional})`} hint={t.credits.bankRemainingHint}>
        {amountField(bankRemaining, setBankRemaining)}
      </Field>
      {bankRemaining.trim() ? (
        <Field label={t.credits.bankRemainingDate}>
          <DateField value={bankDate} onChange={(d) => d && setBankDate(d)} />
        </Field>
      ) : null}
      <Field
        label={`${t.credits.penalty} (${t.common.optional})`}
        hint={
          suggested != null && !penaltyTyped && penalty.trim()
            ? t.credits.penaltySuggested(bank.trim(), percent(suggested, 0))
            : t.credits.penaltyHint
        }
      >
        <Input
          value={penalty}
          onChangeText={(v) => {
            setPenalty(v);
            setPenaltyTyped(true);
          }}
          keyboardType="decimal-pad"
          placeholder="—"
          suffix="%"
        />
      </Field>
      <Field label={`${t.credits.note} (${t.common.optional})`}>
        <Input value={note} onChangeText={setNote} placeholder={t.credits.notePlaceholder} maxLength={200} />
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
