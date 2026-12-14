import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { AlreadyRecordedError, payOccurrence } from '../db/repository';
import { DEFAULT_CURRENCY, amountToInput, currencySymbol, minorFactor, parseAmount } from '../domain/money';
import { recurringAmount, validateRecurringTransfer } from '../domain/recurring';
import { formatDate } from '../i18n';
import { useApp } from '../state/AppProvider';
import { AppText, Button, Card, Empty, ErrorText, Field, Input, Screen } from '../ui/components';
import { AccountPicker, DateField } from '../ui/pickers';
import { space } from '../ui/theme';
import { alert } from '../ui/alert';

/**
 * Pays one occurrence: creates the expense on the chosen account (the income, for a fixed
 * income received, or the transfer between the two chosen accounts) and marks the due date as paid.
 */
export default function Pay() {
  const { t, lang, today, accounts, recurrings, records, fx, money, mutate } = useApp();
  const router = useRouter();
  const params = useLocalSearchParams<{
    recurringId: string;
    dueDate: string;
  }>();
  const recurring = recurrings.find((r) => r.id === Number(params.recurringId));
  const usable = accounts.filter((a) => !a.archived);

  // null = not edited: the amount follows the currency of the chosen account.
  const [typed, setTyped] = useState<string | null>(null);
  const [accountId, setAccountId] = useState<number | null>(
    recurring?.accountId && usable.some((a) => a.id === recurring.accountId) ? recurring.accountId : (usable[0]?.id ?? null),
  );
  const [toAccountId, setToAccountId] = useState<number | null>(
    recurring?.toAccountId && usable.some((a) => a.id === recurring.toAccountId) ? recurring.toAccountId : null,
  );
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!recurring || !params.dueDate)
    return (
      <Screen back title="—">
        {null}
      </Screen>
    );
  const income = recurring.kind === 'income';
  const title = income ? t.recurring.receiveTitle(recurring.name) : t.recurring.payTitle(recurring.name);
  if (usable.length === 0) {
    return (
      <Screen back title={title}>
        <Empty
          icon="wallet-outline"
          text={t.transaction.needAccount}
          action={t.dashboard.createAccount}
          onAction={() => router.replace('/account')}
        />
      </Screen>
    );
  }
  const transfer = recurring.kind === 'transfer';
  const currency = usable.find((a) => a.id === accountId)?.currency ?? DEFAULT_CURRENCY;
  const amount = typed ?? amountToInput(recurringAmount(recurring, fx, currency), currency, lang);
  const alreadyDone = records.some((r) => r.recurringId === recurring.id && r.dueDate === params.dueDate);

  const pay = async () => {
    const value = parseAmount(amount, currency, lang);
    if (!value) return setError(t.transaction.errors.amountRequired);
    if (!accountId) return setError(t.transaction.errors.accountRequired);
    const transferError = transfer ? validateRecurringTransfer(usable, accountId, toAccountId) : null;
    if (transferError) return setError(t.recurring.transferErrors[transferError]);
    setSaving(true);
    try {
      await mutate((db) =>
        payOccurrence(db, recurring, params.dueDate, {
          accountId,
          toAccountId: transfer ? (toAccountId ?? undefined) : undefined,
          date,
          amount: value,
          note: recurring.name,
        }),
      );
      router.back();
    } catch (e) {
      setSaving(false);
      if (!(e instanceof AlreadyRecordedError)) console.warn('[arivo] payment not saved', e);
      alert(t.common.error, e instanceof AlreadyRecordedError ? t.recurring.alreadyPaid : t.common.unexpected);
    }
  };

  return (
    <Screen back title={title}>
      <Card style={{ marginBottom: space.lg }}>
        <AppText variant="caption" muted>
          {t.recurring.due}
        </AppText>
        <AppText variant="h2">{formatDate(params.dueDate, lang)}</AppText>
        <AppText variant="caption" muted>
          {money.format(recurring.amount, recurring.currency)}
          {recurring.currency !== currency ? ` · ${income ? t.recurring.receivedIn(currency) : t.recurring.paidIn(currency)}` : ''}
        </AppText>
      </Card>
      {alreadyDone ? <ErrorText>{t.recurring.alreadyPaid}</ErrorText> : null}
      <Field label={t.transaction.amount}>
        <Input
          large
          value={amount}
          onChangeText={setTyped}
          keyboardType={minorFactor(currency) > 1 ? 'decimal-pad' : 'number-pad'}
          suffix={currencySymbol(currency)}
        />
      </Field>
      <Field label={transfer ? t.transaction.from : income ? t.recurring.receivedOn : t.transaction.account}>
        <AccountPicker
          accounts={usable}
          value={accountId}
          onChange={(id) => {
            setAccountId(id);
            setTyped(null);
            setError(null);
          }}
        />
      </Field>
      {transfer ? (
        <Field label={t.transaction.to} hint={t.recurring.sameCurrencyHint(currency)}>
          <AccountPicker
            accounts={usable.filter((a) => a.currency === currency)}
            value={toAccountId}
            onChange={(id) => {
              setToAccountId(id);
              setError(null);
            }}
            exclude={accountId}
          />
        </Field>
      ) : null}
      <Field label={t.transaction.date}>
        <DateField value={date} onChange={(d) => d && setDate(d)} />
      </Field>
      <ErrorText>{error}</ErrorText>
      <Button
        label={income ? t.recurring.markReceived : t.recurring.pay}
        icon="checkmark"
        onPress={pay}
        loading={saving}
        disabled={alreadyDone}
      />
    </Screen>
  );
}
