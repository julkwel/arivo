import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Image, Modal, Pressable, View } from 'react-native';
import { deleteTransaction, getInvoiceImage, insertTransaction, updateTransaction } from '../db/repository';
import { balanceAfterSave } from '../domain/balances';
import { convertAtRate, defaultRate, parseRate, rateDecimals, rateToInput } from '../domain/foreign';
import { rateBetween } from '../domain/fx';
import { DEFAULT_CURRENCY, amountToInput, currencySymbol, minorFactor, parseAmount, type Currency } from '../domain/money';
import { normalizeNote, outsideDates, suggestExpenses } from '../domain/projects';
import type { TransactionType } from '../domain/types';
import {
  duplicateTransaction,
  normalizeTransaction,
  parseTransactionType,
  validateTransaction,
  type DraftError,
  type TransactionDraft,
} from '../domain/validation';
import { formatDate } from '../i18n';
import { useApp } from '../state/AppProvider';
import { AppText, Button, Card, Chip, Empty, ErrorText, Field, Input, Screen, Segmented, Wrap } from '../ui/components';
import { AccountPicker, CategoryPicker, CurrencyPicker, DateField } from '../ui/pickers';
import { ProjectPicker } from '../ui/projects';
import { space } from '../ui/theme';
import { alert } from '../ui/alert';

export default function TransactionForm() {
  const { t, theme, lang, today, db, accounts, balances, transactions, recurrings, projects, fx, money, mutate, prefs, rateHistory, ensureRatesOn } =
    useApp();
  const router = useRouter();
  const params = useLocalSearchParams<{
    id?: string;
    type?: TransactionType;
    /** Expense of this project (from the project's screen). */
    projectId?: string;
    /** Operation to duplicate: same content, dated today. */
    copyOf?: string;
  }>();
  const existing = params.id ? transactions.find((tx) => tx.id === Number(params.id)) : undefined;
  const source = params.copyOf ? transactions.find((tx) => tx.id === Number(params.copyOf)) : undefined;
  // What the form starts from: the operation edited, or a copy of the one duplicated.
  const start = existing ?? (source ? { ...duplicateTransaction(source, today), id: 0, createdAt: '' } : undefined);
  const usable = accounts.filter((a) => !a.archived || a.id === existing?.accountId || a.id === existing?.toAccountId);
  // A duplicated operation keeps its account unless it was archived since.
  const startAccount = start && usable.some((a) => a.id === start.accountId) ? start.accountId : undefined;
  const firstAccount = startAccount ?? usable[0]?.id ?? 0;
  const currencyOf = (id: number | null | undefined): Currency => accounts.find((a) => a.id === id)?.currency ?? DEFAULT_CURRENCY;

  const [type, setType] = useState<TransactionType>(start?.type ?? parseTransactionType(params.type));
  const [amount, setAmount] = useState(
    start?.originalCurrency && start.originalAmount
      ? amountToInput(start.originalAmount, start.originalCurrency, lang)
      : start
        ? amountToInput(start.amount, currencyOf(start.accountId), lang)
        : '',
  );
  // Currency the amount is typed in; null = the account's.
  const [entry, setEntry] = useState<Currency | null>(start?.originalCurrency ?? null);
  // Exact rate typed by the user; empty = the rate of the operation's date.
  const [rateInput, setRateInput] = useState(
    start?.originalCurrency && start.rate && start.rateDate == null ? rateToInput(start.rate, lang) : '',
  );
  const [fee, setFee] = useState(start?.fee ? amountToInput(start.fee, currencyOf(start.accountId), lang) : '');
  const [received, setReceived] = useState(
    start?.toAmount != null ? amountToInput(start.toAmount, currencyOf(start.toAccountId), lang) : '',
  );
  const [accountId, setAccountId] = useState<number | null>(existing?.accountId ?? firstAccount);
  const [toAccountId, setToAccountId] = useState<number | null>(
    start?.toAccountId ?? usable.find((a) => a.id !== firstAccount)?.id ?? null,
  );
  const [category, setCategory] = useState<string | null>(start?.category ?? (type === 'income' ? 'salary' : 'food'));
  const [note, setNote] = useState(start?.note ?? '');
  const [date, setDate] = useState(start?.date ?? today);
  const [projectId, setProjectId] = useState<number | null>(
    start ? (start.projectId ?? null) : params.projectId && projects.some((p) => p.id === Number(params.projectId)) ? Number(params.projectId) : null,
  );
  const [error, setError] = useState<DraftError | null>(null);
  const [saving, setSaving] = useState(false);
  const [invoice, setInvoice] = useState<string | null>(null);

  const currency = currencyOf(accountId);
  const toCurrency = currencyOf(toAccountId);
  // Between two currencies the received amount is asked for; it defaults to today's rate.
  const crossCurrency = type === 'transfer' && toAccountId != null && toCurrency !== currency;
  // Income or expense typed in another currency: converted at the rate of its date.
  const foreign = type !== 'transfer' && entry != null && entry !== currency ? entry : null;
  const amountCurrency = foreign ?? currency;
  const parsedAmount = parseAmount(amount, amountCurrency, lang);
  const computedRate =
    foreign && type !== 'transfer'
      ? defaultRate({ from: foreign, to: currency, date, type, source: prefs.ratesSource }, rateHistory)
      : null;
  // An edited operation keeps its rate while what decided it does not change.
  const unchanged =
    existing?.originalCurrency === foreign &&
    existing?.rateDate != null &&
    existing.rate != null &&
    existing.date === date &&
    existing.type === type &&
    existing.accountId === accountId;
  const autoRate =
    unchanged && existing?.rate != null && existing.rateDate != null
      ? {
          rate: existing.rate,
          date: existing.rateDate,
          exact: existing.rateDate === date || (computedRate?.date === existing.rateDate && computedRate.exact),
          side: computedRate?.side ?? 'mid',
        }
      : computedRate;
  const manualRate = rateInput.trim() ? parseRate(rateInput, lang) : null;
  const rate = rateInput.trim() ? manualRate : (autoRate?.rate ?? null);
  const converted = foreign && parsedAmount && rate ? convertAtRate(parsedAmount, foreign, currency, rate) : null;
  const rateText = (r: number) =>
    `1 ${foreign} = ${money
      .number(r, rateDecimals(r))
      .replace(/([.,]\d*?)0+$/, '$1')
      .replace(/[.,]$/, '')} ${currency}`;

  // Market rates of a past day can be downloaded; MCB only has what the app saved.
  const missingDay = !!foreign && !unchanged && (!computedRate || (!computedRate.exact && computedRate.source === 'market'));
  useEffect(() => {
    if (missingDay) void ensureRatesOn(date);
  }, [missingDay, date, ensureRatesOn]);

  const suggestedReceived = parsedAmount ? fx.convert(parsedAmount, currency, toCurrency) : null;
  const keyboard = (c: Currency) => (minorFactor(c) > 1 ? 'decimal-pad' : 'number-pad');

  const recurring = existing?.recurringId ? recurrings.find((r) => r.id === existing.recurringId) : undefined;
  const project = projects.find((p) => p.id === projectId);
  const outside = project && type === 'expense' ? outsideDates(project, date) : null;
  // Past expenses to type again: the project's first, then any matching the note.
  const suggestions =
    !existing && type === 'expense'
      ? suggestExpenses(transactions, { projectId, query: note, today }).filter((s) => normalizeNote(s.note) !== normalizeNote(note))
      : [];
  const applySuggestion = (s: (typeof suggestions)[number]) => {
    const account = usable.some((a) => a.id === s.accountId) ? s.accountId : accountId;
    setNote(s.note);
    if (s.category) setCategory(s.category);
    setAccountId(account);
    setEntry(null);
    setRateInput('');
    // The last amount was in its account's currency: only reused on an account of that currency.
    if (currencyOf(account) === currencyOf(s.accountId)) setAmount(amountToInput(s.amount, currencyOf(account), lang));
    setError(null);
  };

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
        amount: foreign ? (converted ?? 0) : (parsedAmount ?? 0),
        fee: fee.trim() ? (parseAmount(fee, currency, lang) ?? -1) : 0,
        toAmount: received.trim() ? (parseAmount(received, toCurrency, lang) ?? -1) : suggestedReceived,
        accountId: accountId ?? 0,
        toAccountId,
        category: category ?? 'other',
        note,
        date,
        recurringId: existing?.recurringId ?? null,
        originalCurrency: foreign,
        originalAmount: foreign ? (parsedAmount ?? 0) : null,
        rate: foreign ? rate : null,
        rateDate: foreign && !rateInput.trim() ? (autoRate?.date ?? null) : null,
        projectId,
      },
      !crossCurrency,
    );
    const problem = validateTransaction(draft);
    if (problem) return setError(problem);
    // Overdrafts are allowed (the user's choice), but a transfer that leaves the source
    // account below zero, or lower than it was, is pointed out once saved.
    const after = balanceAfterSave(balances, draft, existing);
    const warn = draft.type === 'transfer' && after < 0 && after < (balances.get(draft.accountId) ?? 0);
    setSaving(true);
    try {
      await mutate((db) => (existing ? updateTransaction(db, existing.id, draft) : insertTransaction(db, draft)));
      router.back();
      if (warn) {
        const source = accounts.find((a) => a.id === draft.accountId);
        alert(t.transaction.negativeTitle, t.transaction.negativeBody(source?.name ?? '—', money.format(after, source?.currency)));
      }
    } catch (e) {
      setSaving(false);
      console.warn('[arivo] transaction not saved', e);
      alert(t.common.error, t.common.unexpected);
    }
  };

  const remove = () => {
    if (!existing) return;
    const hint = !recurring
      ? ''
      : recurring.kind === 'transfer'
        ? t.transaction.recurringTransferDeleteHint
        : recurring.kind === 'income'
          ? t.transaction.recurringIncomeDeleteHint
          : t.transaction.recurringDeleteHint;
    alert(t.common.delete, `${t.transaction.deleteConfirm}${hint ? `\n\n${hint}` : ''}`, [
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

  const typePicker = (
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
  );

  // A transfer needs a second account: say so instead of a form that cannot be saved.
  if (type === 'transfer' && !existing && usable.length < 2) {
    return (
      <Screen title={t.transaction.new} back>
        {typePicker}
        <Empty
          icon="swap-horizontal-outline"
          text={t.transaction.needTwoAccounts}
          action={t.dashboard.createAccount}
          onAction={() => router.push('/account')}
        />
      </Screen>
    );
  }

  return (
    <Screen title={existing ? t.transaction.edit : t.transaction.new} back>
      {typePicker}
      {!existing && !source && type === 'expense' ? (
        <Button
          label={t.scan.button}
          icon="scan-outline"
          kind="secondary"
          onPress={() => router.replace(projectId != null ? { pathname: '/scan', params: { projectId } } : '/scan')}
          style={{ marginTop: space.md }}
        />
      ) : null}
      {recurring ? (
        <Card style={{ marginTop: space.md }}>
          <AppText variant="caption" muted>
            {recurring.kind === 'transfer'
              ? t.transaction.recurringTransfer
              : recurring.kind === 'income'
                ? t.transaction.recurringIncome
                : t.transaction.recurringPayment}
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
          keyboardType={keyboard(amountCurrency)}
          placeholder="0"
          suffix={currencySymbol(amountCurrency)}
          autoFocus={!existing}
        />
      </Field>

      {type === 'transfer' ? (
        <>
          <AppText variant="caption" muted style={{ marginBottom: space.md }}>
            {t.transaction.transferHint}
          </AppText>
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
          <Field label={t.transaction.currency} hint={foreign ? undefined : t.transaction.currencyHint}>
            <CurrencyPicker
              value={amountCurrency}
              onChange={(c) => {
                setEntry(c === currency ? null : c);
                setRateInput('');
                setError(null);
              }}
            />
          </Field>
          {foreign ? (
            <>
              <Card style={{ marginBottom: space.lg, gap: space.xs }}>
                <AppText variant="caption" muted>
                  {t.transaction.converted(currency)}
                </AppText>
                <AppText variant="h2" color={theme[type]} style={{ fontVariant: ['tabular-nums'] }}>
                  {converted != null ? money.format(converted, currency) : '—'}
                </AppText>
                {rate ? (
                  <AppText variant="caption" muted>
                    {rateText(rate)}
                  </AppText>
                ) : null}
                {!rateInput.trim() && autoRate && !autoRate.exact ? (
                  <AppText variant="caption" color={theme.warning}>
                    {t.transaction.rateFallback(formatDate(date, lang))}
                  </AppText>
                ) : null}
              </Card>
              <Field
                label={t.transaction.rate}
                hint={[
                  rateInput.trim() ? t.transaction.rateManual : '',
                  autoRate
                    ? t.transaction.rateDefault(
                        rateText(autoRate.rate),
                        t.transaction.rateSources[autoRate.side === 'mid' ? 'market' : autoRate.side],
                        formatDate(autoRate.date, lang),
                      )
                    : t.transaction.rateNone,
                ]
                  .filter(Boolean)
                  .join(' ')}
              >
                <Input
                  value={rateInput}
                  onChangeText={(v) => {
                    setRateInput(v);
                    setError(null);
                  }}
                  keyboardType="decimal-pad"
                  placeholder={autoRate ? rateToInput(autoRate.rate, lang) : '0'}
                  suffix={currencySymbol(currency)}
                />
              </Field>
            </>
          ) : null}
          <Field label={t.transaction.category}>
            <CategoryPicker type={type} value={category} onChange={setCategory} />
          </Field>
        </>
      )}
      {type === 'expense' && (projects.some((p) => !p.archived) || project) ? (
        <Field label={`${t.projects.field} (${t.common.optional})`} hint={outside ? t.projects[outside] : undefined}>
          <ProjectPicker projects={projects} value={projectId} onChange={setProjectId} />
        </Field>
      ) : null}
      {type !== 'expense' && project ? (
        <AppText variant="caption" color={theme.warning} style={{ marginBottom: space.md }}>
          {t.projects.onlyExpenses}
        </AppText>
      ) : null}

      <Field label={t.transaction.date}>
        <DateField value={date} onChange={(d) => d && setDate(d)} />
      </Field>
      <Field label={t.transaction.note}>
        <Input value={note} onChangeText={setNote} placeholder={t.transaction.notePlaceholder} maxLength={120} />
      </Field>
      {suggestions.length ? (
        <View style={{ marginTop: -space.sm, marginBottom: space.lg, gap: space.xs }}>
          <AppText variant="caption" muted>
            {t.projects.suggestions}
          </AppText>
          <Wrap>
            {suggestions.map((s) => (
              <Chip
                key={s.note}
                icon="time-outline"
                label={`${s.note} · ${money.format(s.amount, currencyOf(s.accountId))}`}
                onPress={() => applySuggestion(s)}
              />
            ))}
          </Wrap>
        </View>
      ) : null}

      <ErrorText>{error ? t.transaction.errors[error] : null}</ErrorText>
      <Button label={t.common.save} onPress={save} loading={saving} />
      {existing?.invoiceId ? (
        <Button
          label={t.scan.viewInvoice}
          kind="secondary"
          icon="receipt-outline"
          onPress={async () => setInvoice(await getInvoiceImage(db, existing.invoiceId!))}
          style={{ marginTop: space.md }}
        />
      ) : null}
      {existing ? (
        <Button
          label={t.projects.duplicate}
          kind="secondary"
          icon="copy-outline"
          onPress={() => router.replace({ pathname: '/transaction', params: { copyOf: existing.id } })}
          style={{ marginTop: space.md }}
        />
      ) : null}
      {existing ? (
        <Button label={t.common.delete} kind="danger" icon="trash-outline" onPress={remove} style={{ marginTop: space.md }} />
      ) : null}
      <Modal visible={invoice != null} transparent animationType="fade" onRequestClose={() => setInvoice(null)}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t.common.close}
          style={{ flex: 1, backgroundColor: '#000000E6', padding: space.md }}
          onPress={() => setInvoice(null)}
        >
          {invoice ? <Image source={{ uri: invoice }} style={{ flex: 1 }} resizeMode="contain" /> : null}
        </Pressable>
      </Modal>
    </Screen>
  );
}
