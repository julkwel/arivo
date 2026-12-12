import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, KeyboardAvoidingView, Platform, View } from 'react-native';
import { deleteTransaction, insertTransaction, updateTransaction } from '../db/repository';
import { rateBetween } from '../domain/fx';
import { DEFAULT_CURRENCY, amountToInput, currencySymbol, minorFactor, parseAmount, type Currency } from '../domain/money';
import type { TransactionType } from '../domain/types';
import { normalizeTransaction, validateTransaction, type DraftError, type TransactionDraft } from '../domain/validation';
import { useApp } from '../state/AppProvider';
import { AppText, Button, Card, Empty, ErrorText, Field, Input, Screen, Segmented } from '../ui/components';
import { AccountPicker, CategoryPicker, DateField } from '../ui/pickers';
import { space } from '../ui/theme';

export default function TransactionForm() {
  const { t, theme, lang, today, accounts, transactions, recurrings, fx, money, mutate } = useApp();
  const router = useRouter();
  const params = useLocalSearchParams<{
    id?: string;
    type?: TransactionType;
  }>();
  const existing = params.id ? transactions.find((tx) => tx.id === Number(params.id)) : undefined;
  const usable = accounts.filter((a) => !a.archived || a.id === existing?.accountId || a.id === existing?.toAccountId);
  const firstAccount = usable[0]?.id ?? 0;
  const currencyOf = (id: number | null | undefined): Currency => accounts.find((a) => a.id === id)?.currency ?? DEFAULT_CURRENCY;

  const [type, setType] = useState<TransactionType>(existing?.type ?? params.type ?? 'expense');
  const [amount, setAmount] = useState(existing ? amountToInput(existing.amount, currencyOf(existing.accountId), lang) : '');
  const [fee, setFee] = useState(existing?.fee ? amountToInput(existing.fee, currencyOf(existing.accountId), lang) : '');
  const [received, setReceived] = useState(
    existing?.toAmount != null ? amountToInput(existing.toAmount, currencyOf(existing.toAccountId), lang) : '',
  );
  const [accountId, setAccountId] = useState<number | null>(existing?.accountId ?? firstAccount);
  const [toAccountId, setToAccountId] = useState<number | null>(
    existing?.toAccountId ?? usable.find((a) => a.id !== firstAccount)?.id ?? null,
  );
  const [category, setCategory] = useState<string | null>(existing?.category ?? (type === 'income' ? 'salary' : 'food'));
  const [note, setNote] = useState(existing?.note ?? '');
  const [date, setDate] = useState(existing?.date ?? today);
  const [error, setError] = useState<DraftError | null>(null);
  const [saving, setSaving] = useState(false);

  const currency = currencyOf(accountId);
  const toCurrency = currencyOf(toAccountId);
  // Between two currencies the received amount is asked for; it defaults to today's rate.
  const crossCurrency = type === 'transfer' && toAccountId != null && toCurrency !== currency;
  const parsedAmount = parseAmount(amount, currency, lang);
  const suggestedReceived = parsedAmount ? fx.convert(parsedAmount, currency, toCurrency) : null;
  const keyboard = (c: Currency) => (minorFactor(c) > 1 ? 'decimal-pad' : 'number-pad');

  const recurring = existing?.recurringId ? recurrings.find((r) => r.id === existing.recurringId) : undefined;

  const changeType = (ty: TransactionType) => {
    setType(ty);
    if (ty === 'income' && !['salary', 'business', 'gift', 'refund', 'other'].includes(category ?? '')) setCategory('salary');
    if (ty === 'expense' && ['salary', 'business', 'gift', 'refund'].includes(category ?? '')) setCategory('food');
    setError(null);
  };

  const save = async () => {
    const draft: TransactionDraft = normalizeTransaction(
      {
        type,
        amount: parsedAmount ?? 0,
        fee: fee.trim() ? (parseAmount(fee, currency, lang) ?? -1) : 0,
        toAmount: received.trim() ? (parseAmount(received, toCurrency, lang) ?? -1) : suggestedReceived,
        accountId: accountId ?? 0,
        toAccountId,
        category: category ?? 'other',
        note,
        date,
        recurringId: existing?.recurringId ?? null,
      },
      !crossCurrency,
    );
    const problem = validateTransaction(draft);
    if (problem) return setError(problem);
    setSaving(true);
    try {
      await mutate((db) => (existing ? updateTransaction(db, existing.id, draft) : insertTransaction(db, draft)));
      router.back();
    } catch (e) {
      setSaving(false);
      console.warn('[arivo] transaction not saved', e);
      Alert.alert(t.common.error, t.common.unexpected);
    }
  };

  const remove = () => {
    if (!existing) return;
    Alert.alert(t.common.delete, `${t.transaction.deleteConfirm}${recurring ? `\n\n${t.transaction.recurringDeleteHint}` : ''}`, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.common.delete,
        style: 'destructive',
        onPress: async () => {
          await mutate((db) => deleteTransaction(db, existing.id));
          router.back();
        },
      },
    ]);
  };

  if (usable.length === 0) {
    return (
      <Screen title={t.transaction.new} back>
        <Empty
          icon="wallet-outline"
          text={t.transaction.needAccount}
          action={t.dashboard.createAccount}
          onAction={() => router.replace('/account')}
        />
      </Screen>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <Screen title={existing ? t.transaction.edit : t.transaction.new} back>
        <Segmented
          value={type}
          onChange={changeType}
          colors={{
            income: theme.income,
            expense: theme.expense,
            transfer: theme.transfer,
          }}
          options={[
            { value: 'expense', label: t.types.expense },
            { value: 'income', label: t.types.income },
            { value: 'transfer', label: t.types.transfer },
          ]}
        />
        {recurring ? (
          <Card style={{ marginTop: space.md }}>
            <AppText variant="caption" muted>
              {t.transaction.recurringPayment}
            </AppText>
            <AppText variant="bodyStrong">{recurring.name}</AppText>
          </Card>
        ) : null}
        <View style={{ height: space.lg }} />
        <Field label={t.transaction.amount}>
          <Input
            large
            value={amount}
            onChangeText={(v) => {
              setAmount(v);
              setError(null);
            }}
            keyboardType={keyboard(currency)}
            placeholder="0"
            suffix={currencySymbol(currency)}
            autoFocus={!existing}
          />
        </Field>

        {type === 'transfer' ? (
          <>
            <Field label={t.transaction.from}>
              <AccountPicker accounts={usable} value={accountId} onChange={setAccountId} />
            </Field>
            <Field label={t.transaction.to}>
              <AccountPicker accounts={usable} value={toAccountId} onChange={setToAccountId} exclude={accountId} />
            </Field>
            {crossCurrency ? (
              <Field
                label={t.transaction.received}
                hint={t.transaction.receivedHint(
                  `1 ${currency} = ${money.number(rateBetween(currency, toCurrency, fx.table), 4).replace(/[.,]?0+$/, '')} ${toCurrency}`,
                )}
              >
                <Input
                  value={received}
                  onChangeText={(v) => {
                    setReceived(v);
                    setError(null);
                  }}
                  keyboardType={keyboard(toCurrency)}
                  placeholder={suggestedReceived != null ? amountToInput(suggestedReceived, toCurrency, lang) : '0'}
                  suffix={currencySymbol(toCurrency)}
                />
              </Field>
            ) : null}
            <Field label={`${t.transaction.fee} (${t.common.optional})`} hint={t.transaction.feeHint}>
              <Input
                value={fee}
                onChangeText={setFee}
                keyboardType={keyboard(currency)}
                placeholder="0"
                suffix={currencySymbol(currency)}
              />
            </Field>
          </>
        ) : (
          <>
            <Field label={t.transaction.account}>
              <AccountPicker accounts={usable} value={accountId} onChange={setAccountId} />
            </Field>
            <Field label={t.transaction.category}>
              <CategoryPicker type={type} value={category} onChange={setCategory} />
            </Field>
          </>
        )}

        <Field label={t.transaction.date}>
          <DateField value={date} onChange={(d) => d && setDate(d)} />
        </Field>
        <Field label={t.transaction.note}>
          <Input value={note} onChangeText={setNote} placeholder={t.transaction.notePlaceholder} maxLength={120} />
        </Field>

        <ErrorText>{error ? t.transaction.errors[error] : null}</ErrorText>
        <Button label={t.common.save} onPress={save} loading={saving} />
        {existing ? (
          <Button label={t.common.delete} kind="danger" icon="trash-outline" onPress={remove} style={{ marginTop: space.md }} />
        ) : null}
      </Screen>
    </KeyboardAvoidingView>
  );
}
