import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { AccountInUseError, CurrencyLockedError, deleteAccount, insertAccount, setAccountArchived, updateAccount } from '../db/repository';
import { amountToInput, currencySymbol, minorFactor, parseAmount, type Currency } from '../domain/money';
import type { AccountType } from '../domain/types';
import { useApp } from '../state/AppProvider';
import { AppText, Button, Card, Chip, ErrorText, Field, Input, Screen, Segmented, Wrap } from '../ui/components';
import { ACCOUNT_ICONS, CurrencyPicker } from '../ui/pickers';
import { ACCOUNT_COLORS, space } from '../ui/theme';
import { alert } from '../ui/alert';

const TYPES: AccountType[] = ['cash', 'bank', 'mobile', 'savings'];

export default function AccountForm() {
  const { t, theme, lang, accounts, balances, transactions, prefs, money, mutate } = useApp();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id?: string }>();
  const existing = id ? accounts.find((a) => a.id === Number(id)) : undefined;

  const [name, setName] = useState(existing?.name ?? '');
  const [type, setType] = useState<AccountType>(existing?.type ?? 'cash');
  const [color, setColor] = useState(existing?.color ?? ACCOUNT_COLORS[accounts.length % ACCOUNT_COLORS.length]);
  // Negative initial balances (overdrafts) are allowed.
  const [currency, setCurrency] = useState<Currency>(existing?.currency ?? prefs.currency);
  const [negative, setNegative] = useState((existing?.initialBalance ?? 0) < 0);
  const [initial, setInitial] = useState(existing ? amountToInput(Math.abs(existing.initialBalance), existing.currency, lang) : '');
  const [error, setError] = useState<string | null>(null);
  // Amounts of an account with transactions are in its currency for good.
  const currencyLocked = !!existing && transactions.some((tx) => tx.accountId === existing.id || tx.toAccountId === existing.id);

  const save = async () => {
    if (!name.trim()) return setError(t.accounts.nameRequired);
    const amount = initial.trim() ? parseAmount(initial, currency, lang) : 0;
    if (amount == null) return setError(t.transaction.errors.amountRequired);
    const draft = {
      name,
      type,
      color,
      currency,
      initialBalance: negative ? -amount : amount,
    };
    try {
      await mutate((db) => (existing ? updateAccount(db, existing.id, draft) : insertAccount(db, draft)));
      router.back();
    } catch (e) {
      setError(e instanceof CurrencyLockedError ? t.accounts.currencyLocked : t.common.unexpected);
    }
  };

  const archive = async () => {
    if (!existing) return;
    await mutate((db) => setAccountArchived(db, existing.id, !existing.archived));
    router.back();
  };

  const remove = () => {
    if (!existing) return;
    alert(t.common.delete, t.accounts.deleteConfirm, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.common.delete,
        style: 'destructive',
        onPress: async () => {
          try {
            await mutate((db) => deleteAccount(db, existing.id));
            router.back();
          } catch (e) {
            alert(t.common.error, e instanceof AccountInUseError ? t.accounts.inUse : t.common.unexpected);
          }
        },
      },
    ]);
  };

  return (
    <Screen title={existing ? t.accounts.edit : t.accounts.new} back>
      {existing ? (
        <Card style={{ marginBottom: space.lg }}>
          <AppText variant="caption" muted>
            {t.accounts.balance}
          </AppText>
          <AppText variant="hero">{money.format(balances.get(existing.id) ?? 0, existing.currency)}</AppText>
        </Card>
      ) : null}
      <Field label={t.accounts.name}>
        <Input value={name} onChangeText={setName} placeholder={t.accounts.namePlaceholder} maxLength={40} autoFocus={!existing} />
      </Field>
      <Field label={t.accounts.type} hint={type === 'savings' ? t.settings.excludeSavingsHint : undefined}>
        <Wrap>
          {TYPES.map((ty) => (
            <Chip key={ty} icon={ACCOUNT_ICONS[ty]} label={t.accountTypes[ty]} selected={type === ty} onPress={() => setType(ty)} />
          ))}
        </Wrap>
      </Field>
      <Field label={t.accounts.currency} hint={currencyLocked ? t.accounts.currencyLocked : undefined}>
        <CurrencyPicker value={currency} onChange={setCurrency} disabled={currencyLocked} />
      </Field>
      <Field label={t.accounts.initialBalance}>
        <Segmented
          value={negative ? 'neg' : 'pos'}
          onChange={(v) => setNegative(v === 'neg')}
          options={[
            { value: 'pos', label: '+' },
            { value: 'neg', label: '−' },
          ]}
        />
        <Input
          value={initial}
          onChangeText={setInitial}
          keyboardType={minorFactor(currency) > 1 ? 'decimal-pad' : 'number-pad'}
          placeholder="0"
          suffix={currencySymbol(currency)}
        />
      </Field>
      <Field label={t.accounts.color}>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
          {ACCOUNT_COLORS.map((c) => (
            <Pressable
              key={c}
              accessibilityRole="button"
              accessibilityState={{ selected: c === color }}
              onPress={() => setColor(c)}
              style={{
                width: 36,
                height: 36,
                borderRadius: 18,
                backgroundColor: c,
                borderWidth: 3,
                borderColor: c === color ? theme.text : 'transparent',
              }}
            />
          ))}
        </View>
      </Field>
      <ErrorText>{error}</ErrorText>
      <Button label={t.common.save} onPress={save} />
      {existing ? (
        <View style={{ gap: space.md, marginTop: space.md }}>
          <Button
            label={existing.archived ? t.accounts.unarchive : t.accounts.archive}
            kind="secondary"
            icon="archive-outline"
            onPress={archive}
          />
          <Button label={t.common.delete} kind="danger" icon="trash-outline" onPress={remove} />
        </View>
      ) : null}
    </Screen>
  );
}
