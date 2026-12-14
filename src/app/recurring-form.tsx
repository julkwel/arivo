import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { deleteRecurring, insertRecurring, KindLockedError, updateRecurring, type RecurringDraft } from '../db/repository';
import { categoriesFor } from '../domain/categories';
import { rateBetween } from '../domain/fx';
import { amountToInput, currencySymbol, minorFactor, parseAmount, type Currency } from '../domain/money';
import { recurringAmount, validateRecurringTransfer } from '../domain/recurring';
import type { Frequency, RecurringKind } from '../domain/types';
import { useApp } from '../state/AppProvider';
import { AppText, Button, Chip, ErrorText, Field, Input, Screen, Segmented, SwitchRow, Wrap } from '../ui/components';
import { AccountPicker, CategoryPicker, CurrencyPicker, DateField } from '../ui/pickers';
import { space } from '../ui/theme';
import { alert } from '../ui/alert';

const FREQUENCIES: Frequency[] = ['weekly', 'monthly', 'quarterly', 'yearly'];

export default function RecurringForm() {
  const { t, theme, lang, today, accounts, recurrings, records, prefs, fx, money, mutate } = useApp();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const existing = id ? recurrings.find((r) => r.id === Number(id)) : undefined;

  const [kind, setKind] = useState<RecurringKind>(existing?.kind ?? 'expense');
  const [name, setName] = useState(existing?.name ?? '');
  const [chosenCurrency, setCurrency] = useState<Currency>(existing?.currency ?? prefs.currency);
  const [amount, setAmount] = useState(existing ? amountToInput(existing.amount, existing.currency, lang) : '');
  // A fixed rate is expressed in the currency it was set in (the main currency by default).
  const [fixedRate, setFixedRate] = useState(existing?.rate != null);
  const rateCurrency = existing?.rateCurrency ?? prefs.currency;
  const [rate, setRate] = useState(existing?.rate != null ? money.number(existing.rate, 4).replace(/[.,]?0+$/, '') : '');
  const [frequency, setFrequency] = useState<Frequency>(existing?.frequency ?? 'monthly');
  const [startDate, setStartDate] = useState(existing?.startDate ?? today);
  const [endDate, setEndDate] = useState<string | null>(existing?.endDate ?? null);
  const [accountId, setAccountId] = useState<number | null>(existing?.accountId ?? null);
  const [toAccountId, setToAccountId] = useState<number | null>(existing?.toAccountId ?? null);
  const [category, setCategory] = useState(existing?.category ?? 'housing');
  const [active, setActive] = useState(existing?.active ?? true);
  const [remind, setRemind] = useState(existing?.remindDaysBefore ?? 2);
  const [error, setError] = useState<string | null>(null);

  const transfer = kind === 'transfer';
  const income = kind === 'income';
  // Its history would silently mean something else (see updateRecurring).
  const kindLocked = !!existing && records.some((r) => r.recurringId === existing.id);
  const namePlaceholder = transfer
    ? t.recurring.transferNamePlaceholder
    : income
      ? t.recurring.incomeNamePlaceholder
      : t.recurring.namePlaceholder;
  const usable = accounts.filter((a) => !a.archived || a.id === accountId || a.id === toAccountId);
  const source = accounts.find((a) => a.id === accountId);
  // A transfer is in the currency of its two accounts.
  const currency = transfer && source ? source.currency : chosenCurrency;
  const parsedAmount = parseAmount(amount, currency, lang);
  const foreign = !transfer && currency !== rateCurrency;
  const useRate = fixedRate && foreign;
  const parsedRate = Number((lang === 'en' ? rate.replace(/,/g, '') : rate.replace(/[\s\u202F]/g, '').replace(',', '.')).trim());
  const marketRate = rateBetween(currency, rateCurrency, fx.table);

  const toggleFixedRate = (on: boolean) => {
    setFixedRate(on);
    if (on && !rate) setRate(money.number(marketRate, 4).replace(/[.,]?0+$/, ''));
  };

  const changeCurrency = (c: Currency) => {
    setCurrency(c);
    if (c === rateCurrency) setFixedRate(false);
    setRate('');
  };

  const changeKind = (k: RecurringKind) => {
    if (kindLocked && k !== existing?.kind) return setError(t.recurring.kindLocked);
    setKind(k);
    setError(null);
    if (k !== 'transfer' && !categoriesFor(k).some((c) => c.key === category)) setCategory(k === 'income' ? 'salary' : 'housing');
    if (k === 'income' && !existing) setRemind(0);
    if (k === 'transfer' && accountId == null) setAccountId(usable[0]?.id ?? null);
  };

  const changeSource = (id: number | null) => {
    setAccountId(id);
    const from = accounts.find((a) => a.id === id);
    const to = accounts.find((a) => a.id === toAccountId);
    if (to && (to.id === id || to.currency !== from?.currency)) setToAccountId(null);
    setError(null);
  };

  const save = async () => {
    if (!name.trim()) return setError(t.recurring.nameRequired);
    if (!parsedAmount) return setError(t.recurring.amountRequired);
    const transferError = transfer ? validateRecurringTransfer(accounts, accountId, toAccountId) : null;
    if (transferError) return setError(t.recurring.transferErrors[transferError]);
    if (useRate && !(parsedRate > 0)) return setError(t.recurring.rateRequired);
    if (endDate && endDate < startDate) return setError(t.transaction.errors.invalidDate);
    const draft: RecurringDraft = {
      kind,
      name,
      amount: parsedAmount,
      currency,
      rate: useRate ? parsedRate : null,
      rateCurrency: useRate ? rateCurrency : null,
      frequency,
      startDate,
      endDate,
      accountId,
      toAccountId: transfer ? toAccountId : null,
      category: transfer ? 'other' : category,
      active,
      remindDaysBefore: transfer ? 0 : remind,
    };
    try {
      await mutate((db) => (existing ? updateRecurring(db, existing.id, draft) : insertRecurring(db, draft)));
      router.back();
    } catch (e) {
      if (e instanceof KindLockedError) return setError(t.recurring.kindLocked);
      throw e;
    }
  };

  const remove = () => {
    if (!existing) return;
    alert(t.common.delete, t.recurring.deleteConfirm, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.common.delete,
        style: 'destructive',
        onPress: async () => {
          await mutate((db) => deleteRecurring(db, existing.id));
          router.back();
        },
      },
    ]);
  };

  return (
    <Screen title={existing ? t.recurring.edit : t.recurring.new} back>
      <Segmented
        value={kind}
        onChange={changeKind}
        colors={{ expense: theme.expense, income: theme.income, transfer: theme.transfer }}
        options={[
          { value: 'expense', label: t.recurring.kinds.expense },
          { value: 'income', label: t.recurring.kinds.income },
          { value: 'transfer', label: t.recurring.kinds.transfer },
        ]}
      />
      {transfer || income ? (
        <AppText variant="caption" muted style={{ marginTop: space.sm }}>
          {transfer ? t.recurring.transferHint : t.recurring.incomeHint}
        </AppText>
      ) : null}
      <View style={{ height: space.lg }} />
      <Field label={t.recurring.name}>
        <Input
          value={name}
          onChangeText={setName}
          placeholder={namePlaceholder}
          maxLength={40}
        />
      </Field>
      {transfer ? (
        <>
          <Field label={t.transaction.from}>
            <AccountPicker accounts={usable} value={accountId} onChange={changeSource} />
          </Field>
          <Field label={t.transaction.to} hint={source ? t.recurring.sameCurrencyHint(source.currency) : undefined}>
            <AccountPicker
              accounts={usable.filter((a) => a.currency === source?.currency)}
              value={toAccountId}
              onChange={(v) => {
                setToAccountId(v);
                setError(null);
              }}
              exclude={accountId}
            />
          </Field>
        </>
      ) : (
        <Field label={t.recurring.currency}>
          <CurrencyPicker value={currency} onChange={changeCurrency} />
        </Field>
      )}
      <Field
        label={t.recurring.amount}
        hint={
          !transfer && currency !== prefs.currency && parsedAmount && (!useRate || parsedRate > 0)
            ? `${t.recurring.converted} ${money.format(
                recurringAmount(
                  {
                    amount: parsedAmount,
                    currency,
                    rate: useRate ? parsedRate : null,
                    rateCurrency: useRate ? rateCurrency : null,
                  },
                  fx,
                ),
              )}`
            : undefined
        }
      >
        <Input
          large
          value={amount}
          onChangeText={setAmount}
          keyboardType={minorFactor(currency) > 1 ? 'decimal-pad' : 'number-pad'}
          placeholder="0"
          suffix={currencySymbol(currency)}
        />
      </Field>
      {foreign ? (
        <>
          <SwitchRow label={t.recurring.fixedRate} hint={t.recurring.fixedRateHint} value={fixedRate} onChange={toggleFixedRate} />
          {fixedRate ? (
            <Field label={t.recurring.rate(currency, rateCurrency)}>
              <Input value={rate} onChangeText={setRate} keyboardType="decimal-pad" suffix={currencySymbol(rateCurrency)} />
            </Field>
          ) : null}
        </>
      ) : null}
      <Field label={t.recurring.frequency}>
        <Wrap>
          {FREQUENCIES.map((f) => (
            <Chip key={f} label={t.frequencies[f]} selected={frequency === f} onPress={() => setFrequency(f)} />
          ))}
        </Wrap>
      </Field>
      <Field label={t.recurring.firstDue}>
        <DateField value={startDate} onChange={(d) => d && setStartDate(d)} />
      </Field>
      <Field label={t.recurring.endDate}>
        <DateField value={endDate} onChange={setEndDate} allowClear />
      </Field>
      {transfer ? null : (
        <>
          <Field label={t.recurring.category}>
            <CategoryPicker type={income ? 'income' : 'expense'} value={category} onChange={setCategory} />
          </Field>
          <Field label={income ? t.recurring.incomeAccount : t.recurring.account}>
            <AccountPicker
              accounts={accounts.filter((a) => !a.archived || a.id === accountId)}
              value={accountId}
              onChange={setAccountId}
              allowNone
              noneLabel={income ? t.recurring.anyAccountIncome : t.recurring.anyAccount}
            />
          </Field>
          <Field label={t.recurring.remind}>
            <Wrap>
              {[0, 1, 2, 3, 5, 7].map((d) => (
                <Chip
                  key={d}
                  label={d === 0 ? t.common.today : t.common.days(d)}
                  selected={remind === d}
                  onPress={() => setRemind(d)}
                />
              ))}
            </Wrap>
          </Field>
        </>
      )}
      <SwitchRow label={t.recurring.active} value={active} onChange={setActive} />
      <ErrorText>{error}</ErrorText>
      <Button label={t.common.save} onPress={save} />
      {existing ? (
        <Button label={t.common.delete} kind="danger" icon="trash-outline" onPress={remove} style={{ marginTop: space.md }} />
      ) : null}
    </Screen>
  );
}
