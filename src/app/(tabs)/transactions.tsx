import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { SectionList, StyleSheet, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { EXPENSE_CATEGORIES, INCOME_CATEGORIES } from '../../domain/categories';
import { addMonths, endOfMonth, startOfMonth } from '../../domain/dates';
import { EMPTY_FILTERS, filterTransactions, groupByMonth, type HistoryFilters } from '../../domain/history';
import type { Transaction } from '../../domain/types';
import { formatMonth } from '../../i18n';
import { useApp } from '../../state/AppProvider';
import { AppText, Chip, ChipRow, Empty, IconButton } from '../../ui/components';
import { TransactionRow } from '../../ui/pickers';
import { radius, space } from '../../ui/theme';

type Period = 'all' | 'month' | 'last' | '3m';

export default function History() {
  const { theme, t, lang, today, transactions, mainTransactions, accounts, projects, money } = useApp();
  const router = useRouter();
  const insets = useSafeAreaInsets();
  const params = useLocalSearchParams<{ accountId?: string }>();
  const [filters, setFilters] = useState<HistoryFilters>(EMPTY_FILTERS);
  const [period, setPeriod] = useState<Period>('all');
  const [showFilters, setShowFilters] = useState(false);

  // Opened from an account: pre-filter on it (the tab stays mounted, so follow param changes).
  const [seenAccountParam, setSeenAccountParam] = useState<string>();
  if (params.accountId !== seenAccountParam) {
    setSeenAccountParam(params.accountId);
    if (params.accountId) {
      setFilters((f) => ({ ...f, accountId: Number(params.accountId) }));
      setShowFilters(true);
    }
  }

  const setPeriodFilter = (p: Period) => {
    setPeriod(p);
    const m = startOfMonth(today);
    const range: Record<Period, [string | null, string | null]> = {
      all: [null, null],
      month: [m, endOfMonth(m)],
      last: [addMonths(m, -1), endOfMonth(addMonths(m, -1))],
      '3m': [addMonths(m, -2), endOfMonth(m)],
    };
    setFilters((f) => ({ ...f, from: range[p][0], to: range[p][1] }));
  };

  const accountName = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts]);
  const projectName = useMemo(() => new Map(projects.map((p) => [p.id, p.name])), [projects]);
  const labelOf = (tx: Transaction) =>
    [
      tx.category ? t.categories[tx.category] : '',
      accountName.get(tx.accountId),
      tx.toAccountId ? accountName.get(tx.toAccountId) : '',
      t.types[tx.type],
      tx.projectId != null ? projectName.get(tx.projectId) : '',
    ].join(' ');

  const groups = useMemo(
    () => {
      // Month totals mix accounts, so they use the amounts converted to the main currency.
      const inMain = new Map(mainTransactions.map((tx) => [tx.id, tx]));
      return groupByMonth(filterTransactions(transactions, filters, labelOf), (tx) => inMain.get(tx.id) ?? tx).map((g) => ({
        ...g,
        data: g.transactions,
      }));
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [transactions, mainTransactions, filters, t, accountName, projectName],
  );
  const active = filters.type !== 'all' || filters.accountId != null || filters.category != null || filters.projectId != null || period !== 'all';
  const categories =
    filters.type === 'income'
      ? INCOME_CATEGORIES
      : filters.type === 'expense'
        ? EXPENSE_CATEGORIES
        : [...EXPENSE_CATEGORIES, ...INCOME_CATEGORIES.slice(0, -1)];

  return (
    <View
      style={{
        flex: 1,
        backgroundColor: theme.bg,
        paddingTop: insets.top + space.sm,
      }}
    >
      <View style={styles.header}>
        <AppText variant="title" style={{ flex: 1 }}>
          {t.history.title}
        </AppText>
        <IconButton icon="scan-outline" label={t.scan.button} onPress={() => router.push('/scan')} />
        <View style={{ width: space.sm }} />
        <IconButton
          icon={showFilters ? 'options' : 'options-outline'}
          color={active ? theme.accentText : undefined}
          label={t.history.filters}
          onPress={() => setShowFilters((s) => !s)}
        />
      </View>
      <View style={[styles.search, { backgroundColor: theme.surface, borderColor: theme.border }]}>
        <Ionicons name="search" size={18} color={theme.textMuted} />
        <TextInput
          value={filters.query}
          onChangeText={(query) => setFilters((f) => ({ ...f, query }))}
          placeholder={t.history.search}
          placeholderTextColor={theme.textFaint}
          style={{
            flex: 1,
            color: theme.text,
            fontSize: 15,
            paddingVertical: 10,
          }}
          clearButtonMode="while-editing"
        />
      </View>
      {showFilters ? (
        <View
          style={{
            gap: space.sm,
            paddingHorizontal: space.lg,
            marginBottom: space.sm,
          }}
        >
          <ChipRow>
            {(['all', 'income', 'expense', 'transfer'] as const).map((ty) => (
              <Chip
                key={ty}
                label={ty === 'all' ? t.common.all : t.types[ty]}
                color={ty === 'all' ? undefined : theme[ty]}
                selected={filters.type === ty}
                onPress={() => setFilters((f) => ({ ...f, type: ty, category: null }))}
              />
            ))}
          </ChipRow>
          <ChipRow>
            {(['all', 'month', 'last', '3m'] as const).map((p) => (
              <Chip
                key={p}
                icon={p === 'all' ? 'calendar-outline' : undefined}
                label={
                  {
                    all: t.history.allTime,
                    month: t.history.thisMonth,
                    last: t.history.lastMonth,
                    '3m': t.history.last3,
                  }[p]
                }
                selected={period === p}
                onPress={() => setPeriodFilter(p)}
              />
            ))}
          </ChipRow>
          <ChipRow>
            <Chip
              label={`${t.history.account}: ${t.common.all}`}
              selected={filters.accountId == null}
              onPress={() => setFilters((f) => ({ ...f, accountId: null }))}
            />
            {accounts.map((a) => (
              <Chip
                key={a.id}
                label={a.name}
                color={a.color}
                selected={filters.accountId === a.id}
                onPress={() => setFilters((f) => ({ ...f, accountId: a.id }))}
              />
            ))}
          </ChipRow>
          {filters.type !== 'transfer' ? (
            <ChipRow>
              <Chip
                label={`${t.history.category}: ${t.common.all}`}
                selected={filters.category == null}
                onPress={() => setFilters((f) => ({ ...f, category: null }))}
              />
              {categories.map((c) => (
                <Chip
                  key={c.key}
                  label={t.categories[c.key]}
                  color={c.color}
                  selected={filters.category === c.key}
                  onPress={() => setFilters((f) => ({ ...f, category: c.key }))}
                />
              ))}
            </ChipRow>
          ) : null}
          {projects.length && filters.type !== 'income' && filters.type !== 'transfer' ? (
            <ChipRow>
              <Chip
                label={`${t.projects.field}: ${t.common.all}`}
                selected={filters.projectId == null}
                onPress={() => setFilters((f) => ({ ...f, projectId: null }))}
              />
              {projects.map((p) => (
                <Chip
                  key={p.id}
                  icon="hammer-outline"
                  label={p.name}
                  selected={filters.projectId === p.id}
                  onPress={() => setFilters((f) => ({ ...f, projectId: p.id }))}
                />
              ))}
            </ChipRow>
          ) : null}
          {active ? (
            <Chip
              icon="close"
              label={t.history.reset}
              onPress={() => {
                setFilters({ ...EMPTY_FILTERS, query: filters.query });
                setPeriod('all');
              }}
            />
          ) : null}
        </View>
      ) : null}
      <SectionList
        sections={groups}
        keyExtractor={(tx) => String(tx.id)}
        stickySectionHeadersEnabled={false}
        contentContainerStyle={{
          paddingHorizontal: space.lg,
          paddingBottom: 120,
        }}
        keyboardShouldPersistTaps="handled"
        ListEmptyComponent={<Empty icon="search-outline" text={t.history.empty} />}
        renderSectionHeader={({ section }) => (
          <View style={styles.sectionHeader}>
            <AppText variant="h2">{formatMonth(section.month, lang)}</AppText>
            <AppText variant="caption" muted>
              <AppText variant="caption" color={theme.income}>
                {money.format(section.income, undefined, { signed: true })}
              </AppText>
              {'  '}
              <AppText variant="caption" color={theme.expense}>
                {money.format(-section.expense)}
              </AppText>
            </AppText>
          </View>
        )}
        renderItem={({ item }) => (
          <TransactionRow
            tx={item}
            accountId={filters.accountId}
            onPress={() => router.push({ pathname: '/transaction', params: { id: item.id } })}
          />
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: space.lg,
    paddingBottom: space.md,
  },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginHorizontal: space.lg,
    marginBottom: space.md,
    paddingHorizontal: space.md,
    borderRadius: radius.md,
    borderWidth: StyleSheet.hairlineWidth,
  },
  sectionHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'baseline',
    marginTop: space.lg,
    marginBottom: space.xs,
  },
});
