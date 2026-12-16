import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { categoriesFor, findCategory } from '../domain/categories';
import { addDays, addMonths, daysInMonth, parts } from '../domain/dates';
import { CURRENCIES, currencySymbol, type Currency } from '../domain/money';
import type { Account, ISODate, Transaction, TransactionType } from '../domain/types';
import { formatDate, formatMonth, weekdayInitials } from '../i18n';
import { useApp } from '../state/AppProvider';
import type { RatesSourceSetting } from '../state/settings';
import { AppText, Chip, ChipRow, Field, IconBadge, Segmented, Wrap, type IconName } from './components';
import { radius, space } from './theme';

export const ACCOUNT_ICONS: Record<Account['type'], IconName> = {
  cash: 'cash-outline',
  bank: 'business-outline',
  mobile: 'phone-portrait-outline',
  savings: 'shield-checkmark-outline',
};

/** Choice of the rates used for conversions (market or MCB), saved in the settings. */
export function RatesSourceField() {
  const { t, prefs, mcb, setSetting } = useApp();
  const unavailable = prefs.ratesSource === 'mcb' && !mcb;
  return (
    <Field label={t.rates.conversionSource} hint={unavailable ? t.rates.mcbUnavailable : t.rates.conversionHint}>
      <Segmented<RatesSourceSetting>
        value={prefs.ratesSource}
        onChange={(v) => setSetting('ratesSource', v)}
        options={[
          { value: 'market', label: t.rates.sourceMarket },
          { value: 'mcb', label: t.rates.sourceMcb },
        ]}
      />
    </Field>
  );
}

/** Field showing a currency; opens the list of supported currencies. */
export function CurrencyPicker({ value, onChange, disabled }: { value: Currency; onChange: (c: Currency) => void; disabled?: boolean }) {
  const { theme, t } = useApp();
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable
        disabled={disabled}
        onPress={() => setOpen(true)}
        accessibilityRole="button"
        accessibilityState={{ disabled }}
        style={({ pressed }) => [
          styles.currencyField,
          {
            backgroundColor: theme.surface,
            borderColor: theme.border,
            opacity: disabled ? 0.5 : pressed ? 0.7 : 1,
          },
        ]}
      >
        <AppText variant="bodyStrong">{value}</AppText>
        <AppText muted style={{ flex: 1 }} numberOfLines={1}>
          {t.currencies[value]}
        </AppText>
        <AppText muted>{currencySymbol(value)}</AppText>
        {disabled ? null : <Ionicons name="chevron-down" size={18} color={theme.textMuted} />}
      </Pressable>
      <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
        <Pressable style={styles.backdrop} onPress={() => setOpen(false)}>
          <Pressable style={[styles.calendar, styles.currencyList, { backgroundColor: theme.surface }]} onPress={() => {}}>
            <ScrollView>
              {CURRENCIES.map((c) => (
                <Pressable
                  key={c}
                  onPress={() => {
                    onChange(c);
                    setOpen(false);
                  }}
                  style={({ pressed }) => [styles.currencyRow, pressed && { opacity: 0.6 }]}
                >
                  <AppText variant="bodyStrong" style={{ width: 48 }}>
                    {c}
                  </AppText>
                  <AppText style={{ flex: 1 }} numberOfLines={1}>
                    {t.currencies[c]}
                  </AppText>
                  <AppText muted>{currencySymbol(c)}</AppText>
                  {/* A transparent glyph renders black on Android: keep the space with an empty box instead. */}
                  {c === value ? <Ionicons name="checkmark" size={18} color={theme.accentText} /> : <View style={{ width: 18 }} />}
                </Pressable>
              ))}
            </ScrollView>
          </Pressable>
        </Pressable>
      </Modal>
    </>
  );
}

/** Date chip that opens a month calendar; quick buttons for today / yesterday (or `presets`). */
export function DateField({
  value,
  onChange,
  allowClear,
  clearLabel,
  presets,
}: {
  value: ISODate | null;
  onChange: (d: ISODate | null) => void;
  allowClear?: boolean;
  /** Label of the "no date" chip (default: no end). */
  clearLabel?: string;
  /** Quick buttons shown instead of today / yesterday. */
  presets?: { label: string; date: ISODate }[];
}) {
  const { t, lang, today } = useApp();
  const [open, setOpen] = useState(false);
  const quick = presets ?? [
    { label: t.common.today, date: today },
    { label: t.common.yesterday, date: addDays(today, -1) },
  ];
  const other = !!value && !quick.some((p) => p.date === value);
  return (
    <>
      <ChipRow>
        {quick.map((p) => (
          <Chip key={p.label} label={p.label} selected={value === p.date} onPress={() => onChange(p.date)} />
        ))}
        <Chip icon="calendar-outline" label={other && value ? formatDate(value, lang) : '…'} selected={other} onPress={() => setOpen(true)} />
        {allowClear ? <Chip label={clearLabel ?? t.recurring.noEnd} selected={!value} onPress={() => onChange(null)} /> : null}
      </ChipRow>
      <CalendarModal
        visible={open}
        value={value ?? today}
        onClose={() => setOpen(false)}
        onPick={(d) => {
          onChange(d);
          setOpen(false);
        }}
      />
    </>
  );
}

export function CalendarModal({
  visible,
  value,
  onPick,
  onClose,
}: {
  visible: boolean;
  value: ISODate;
  onPick: (d: ISODate) => void;
  onClose: () => void;
}) {
  const { theme, lang, today, t } = useApp();
  const [month, setMonth] = useState(value.slice(0, 7) + '-01');
  const [y, m] = parts(month);
  // Monday-first grid.
  const firstWeekday = (new Date(y, m - 1, 1).getDay() + 6) % 7;
  const cells: (ISODate | null)[] = [
    ...Array<null>(firstWeekday).fill(null),
    ...Array.from({ length: daysInMonth(y, m) }, (_, i) => `${month.slice(0, 8)}${String(i + 1).padStart(2, '0')}`),
  ];
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose} onShow={() => setMonth(value.slice(0, 7) + '-01')}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={[styles.calendar, { backgroundColor: theme.surface }]} onPress={() => {}}>
          <View style={styles.calHeader}>
            {/* A year at a time too: a credit's dates can be years away. */}
            <Pressable hitSlop={10} accessibilityLabel={t.common.previousYear} onPress={() => setMonth(addMonths(month, -12))}>
              <Ionicons name="play-back-outline" size={18} color={theme.textMuted} />
            </Pressable>
            <Pressable hitSlop={10} accessibilityLabel={t.common.previous} onPress={() => setMonth(addMonths(month, -1))}>
              <Ionicons name="chevron-back" size={22} color={theme.text} />
            </Pressable>
            <AppText variant="h2" style={{ flex: 1, textAlign: 'center' }}>
              {formatMonth(month.slice(0, 7), lang)}
            </AppText>
            <Pressable hitSlop={10} accessibilityLabel={t.common.next} onPress={() => setMonth(addMonths(month, 1))}>
              <Ionicons name="chevron-forward" size={22} color={theme.text} />
            </Pressable>
            <Pressable hitSlop={10} accessibilityLabel={t.common.nextYear} onPress={() => setMonth(addMonths(month, 12))}>
              <Ionicons name="play-forward-outline" size={18} color={theme.textMuted} />
            </Pressable>
          </View>
          <View style={styles.grid}>
            {weekdayInitials(lang).map((d, i) => (
              <View key={`h${i}`} style={styles.cell}>
                <AppText variant="caption" muted>
                  {d}
                </AppText>
              </View>
            ))}
            {cells.map((d, i) => {
              const selected = d === value;
              return (
                <Pressable key={i} style={styles.cell} disabled={!d} onPress={() => d && onPick(d)}>
                  {d ? (
                    <View
                      style={[
                        styles.day,
                        selected && { backgroundColor: theme.accent },
                        !selected &&
                          d === today && {
                            borderWidth: 1,
                            borderColor: theme.accent,
                          },
                      ]}
                    >
                      <AppText color={selected ? theme.onAccent : theme.text}>{Number(d.slice(8))}</AppText>
                    </View>
                  ) : null}
                </Pressable>
              );
            })}
          </View>
          <Pressable onPress={() => onPick(today)} style={{ alignSelf: 'center', padding: space.md }}>
            <AppText color={theme.accentText}>{t.common.today}</AppText>
          </Pressable>
        </Pressable>
      </Pressable>
    </Modal>
  );
}

export function AccountPicker({
  accounts,
  value,
  onChange,
  exclude,
  allowNone,
  noneLabel,
}: {
  accounts: Account[];
  value: number | null;
  onChange: (id: number | null) => void;
  exclude?: number | null;
  allowNone?: boolean;
  noneLabel?: string;
}) {
  const { balances, money } = useApp();
  return (
    <Wrap>
      {allowNone ? <Chip label={noneLabel ?? '—'} selected={value == null} onPress={() => onChange(null)} /> : null}
      {accounts
        .filter((a) => a.id !== exclude)
        .map((a) => (
          <Chip
            key={a.id}
            icon={ACCOUNT_ICONS[a.type]}
            color={a.color}
            label={`${a.name} · ${money.format(balances.get(a.id) ?? 0, a.currency)}`}
            selected={value === a.id}
            onPress={() => onChange(a.id)}
          />
        ))}
    </Wrap>
  );
}

export function CategoryPicker({
  type,
  value,
  onChange,
}: {
  type: TransactionType;
  value: string | null;
  onChange: (key: string) => void;
}) {
  const { t } = useApp();
  return (
    <Wrap>
      {categoriesFor(type).map((c) => (
        <Chip
          key={c.key}
          icon={c.icon as IconName}
          color={c.color}
          label={t.categories[c.key]}
          selected={value === c.key}
          onPress={() => onChange(c.key)}
        />
      ))}
    </Wrap>
  );
}

/** One line of history: icon, label, account, signed amount coloured by type. */
/**
 * One operation of a list. Seen from `accountId` (history filtered on an account), a
 * transfer reads as money sent ("→ Savings", −) or received ("← Main", +).
 */
export function TransactionRow({
  tx,
  onPress,
  onLongPress,
  accountId,
}: {
  tx: Transaction;
  onPress?: () => void;
  onLongPress?: () => void;
  accountId?: number | null;
}) {
  const { theme, t, lang, accounts, projects, money } = useApp();
  const account = (id: number | null) => accounts.find((a) => a.id === id);
  const project = tx.projectId != null ? projects.find((p) => p.id === tx.projectId) : undefined;
  const name = (id: number | null) => account(id)?.name ?? '—';
  const from = account(tx.accountId);
  const to = account(tx.toAccountId);
  const side = tx.type !== 'transfer' || accountId == null ? null : accountId === tx.toAccountId ? 'in' : accountId === tx.accountId ? 'out' : null;
  // Between currencies, show what was sent and what was received.
  const received = tx.type === 'transfer' && side !== 'in' && to && from && to.currency !== from.currency ? to : null;
  const color = theme[tx.type];
  let icon: IconName;
  let title: string;
  let subtitle: string;
  if (tx.type === 'transfer') {
    icon = side === 'in' ? 'arrow-down' : side === 'out' ? 'arrow-up' : 'swap-horizontal';
    title = tx.note || t.types.transfer;
    subtitle =
      side === 'in'
        ? t.transaction.receivedFrom(name(tx.accountId))
        : side === 'out'
          ? t.transaction.sentTo(name(tx.toAccountId))
          : `${name(tx.accountId)} → ${name(tx.toAccountId)}`;
  } else {
    const cat = findCategory(tx.category, tx.type);
    icon = cat.icon as IconName;
    title = tx.note || t.categories[cat.key];
    subtitle = `${tx.note ? t.categories[cat.key] + ' · ' : ''}${name(tx.accountId)}${project ? ` · ${project.name}` : ''}`;
  }
  const sign = tx.type === 'income' || side === 'in' ? '+' : tx.type === 'expense' || side === 'out' ? '-' : '';
  // Received side: the amount credited, in the destination currency, without the fee.
  const shown = side === 'in' ? { amount: tx.toAmount ?? tx.amount, currency: to?.currency } : { amount: tx.amount, currency: from?.currency };
  return (
    <Pressable onPress={onPress} onLongPress={onLongPress} style={({ pressed }) => [styles.txRow, pressed && { opacity: 0.7 }]}>
      <IconBadge icon={icon} color={color} />
      <View style={{ flex: 1, gap: 2 }}>
        <AppText variant="bodyStrong" numberOfLines={1}>
          {title}
        </AppText>
        <AppText variant="caption" muted numberOfLines={1}>
          {subtitle}
        </AppText>
      </View>
      <View style={{ alignItems: 'flex-end', gap: 2 }}>
        <AppText variant="bodyStrong" color={color} style={{ fontVariant: ['tabular-nums'] }}>
          {sign}
          {money.format(shown.amount, shown.currency)}
        </AppText>
        {received ? (
          <AppText variant="caption" color={color} style={{ fontVariant: ['tabular-nums'] }}>
            → {money.format(tx.toAmount ?? tx.amount, received.currency)}
          </AppText>
        ) : null}
        {tx.originalCurrency && tx.originalAmount ? (
          <AppText variant="caption" muted style={{ fontVariant: ['tabular-nums'] }}>
            {money.format(tx.originalAmount, tx.originalCurrency)}
          </AppText>
        ) : null}
        <AppText variant="caption" muted>
          {tx.fee > 0 && side !== 'in' ? `${t.transaction.fee} ${money.format(tx.fee, from?.currency)} · ` : ''}
          {formatDate(tx.date, lang, false)}
        </AppText>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: '#000a',
    justifyContent: 'center',
    padding: space.xl,
  },
  calendar: { borderRadius: radius.lg, padding: space.lg },
  currencyList: { maxHeight: '80%', paddingVertical: space.sm },
  currencyField: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    paddingHorizontal: space.lg,
    paddingVertical: 14,
  },
  currencyRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: 12,
  },
  calHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: space.md,
  },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: {
    width: `${100 / 7}%`,
    aspectRatio: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
  day: {
    width: 36,
    height: 36,
    borderRadius: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  txRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
  },
});
