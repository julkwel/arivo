import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { accountDistribution, periodTotals } from '../../domain/balances';
import { findCategory } from '../../domain/categories';
import { endOfMonth, startOfMonth } from '../../domain/dates';
import { computeForecast } from '../../domain/forecast';
import { goalStates } from '../../domain/goals';
import { loanStates, summarizeLoans } from '../../domain/loans';
import { formatDate, formatMonth } from '../../i18n';
import { useApp } from '../../state/AppProvider';
import { Amount, AppText, BigAmount, Card, Empty, IconButton, Screen, SectionTitle, StackBar, type IconName } from '../../ui/components';
import { GoalProgress, goalAdvice, goalStatusColor } from '../../ui/goals';
import { OccurrenceRow } from '../../ui/OccurrenceRow';
import { ACCOUNT_ICONS, TransactionRow } from '../../ui/pickers';
import { SyncBanner } from '../../ui/SyncBanner';
import { space } from '../../ui/theme';

export default function Dashboard() {
  const app = useApp();
  const { theme, t, lang, today, prefs, accounts, transactions, balances, fx, money, mainTransactions, multiCurrency } = app;
  const router = useRouter();
  const scope = { excludeSavings: prefs.excludeSavings };

  const forecast = useMemo(
    () =>
      computeForecast({
        accounts,
        transactions,
        recurrings: app.recurrings,
        records: app.records,
        today,
        scope,
        lowBudgetThreshold: prefs.lowBudgetThreshold,
        dueSoonDays: 3,
        fx,
        ...(prefs.reserveGoals ? { goals: app.goals, goalContributions: app.goalContributions } : {}),
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [
      accounts,
      transactions,
      app.recurrings,
      app.records,
      app.goals,
      app.goalContributions,
      today,
      prefs.excludeSavings,
      prefs.lowBudgetThreshold,
      prefs.reserveGoals,
      fx,
    ],
  );
  // Fixed expenses (−) and incomes (+) still due this month, by date.
  const upcoming = [...forecast.pending, ...forecast.expectedIncome].sort((a, b) => a.dueDate.localeCompare(b.dueDate));
  const month = periodTotals(mainTransactions, startOfMonth(today), endOfMonth(today));
  const distribution = accountDistribution(accounts, balances, scope, fx);
  const hasSavings = accounts.some((a) => a.type === 'savings' && !a.archived);
  const loansSummary = useMemo(
    () => summarizeLoans(loanStates(app.loans, app.loanRepayments, today)),
    [app.loans, app.loanRepayments, today],
  );
  const activeGoals = useMemo(
    () => goalStates(app.goals, app.goalContributions, today).filter((s) => !s.goal.archived),
    [app.goals, app.goalContributions, today],
  );

  return (
    <Screen>
      <View style={styles.top}>
        <View style={{ flex: 1 }}>
          <AppText variant="h2">{t.dashboard.hello} 👋</AppText>
          <AppText variant="caption" muted>
            {formatMonth(today.slice(0, 7), lang)}
          </AppText>
        </View>
        <IconButton icon="bar-chart-outline" label={t.dashboard.analytics} onPress={() => router.push('/analytics')} />
        <View>
          <IconButton icon="notifications-outline" label={t.forecast.alerts} onPress={() => router.push('/forecast')} />
          {forecast.alerts.length ? <View style={[styles.badge, { backgroundColor: theme.accent }]} /> : null}
        </View>
      </View>

      <View style={{ marginTop: space.lg }}>
        <SyncBanner />
      </View>

      <View style={{ marginTop: space.sm, marginBottom: space.lg }}>
        <AppText variant="caption" muted>
          {t.dashboard.totalBalance}
          {prefs.excludeSavings && hasSavings ? ` · ${t.dashboard.savingsExcluded}` : ''}
        </AppText>
        <BigAmount value={forecast.balance} color={forecast.balance < 0 ? theme.expense : undefined} />
        {forecast.reserved > 0 ? (
          <AppText variant="caption" muted onPress={() => router.push('/goals')}>
            {t.dashboard.reserved(money.format(forecast.reserved))} ›
          </AppText>
        ) : null}
        {multiCurrency ? (
          <AppText variant="caption" muted onPress={() => router.push('/rates')}>
            {t.rates.convertedNote(prefs.currency, formatDate(fx.table.date, lang))} ›
          </AppText>
        ) : null}
      </View>

      {accounts.length === 0 ? (
        <Card>
          <Empty
            icon="wallet-outline"
            text={t.dashboard.noAccount}
            action={t.dashboard.createAccount}
            onAction={() => router.push('/account')}
          />
        </Card>
      ) : null}

      <View style={styles.row2}>
        <Stat icon="arrow-down" color={theme.income} label={t.dashboard.income} value={month.income} />
        <Stat icon="arrow-up" color={theme.expense} label={t.dashboard.expense} value={month.expense} />
      </View>

      <Card style={{ marginTop: space.md }} onPress={() => router.push('/forecast')}>
        <View style={styles.between}>
          <AppText variant="caption" muted>
            {t.dashboard.projected}
          </AppText>
          <Ionicons name="chevron-forward" size={16} color={theme.textFaint} />
        </View>
        <Amount
          value={forecast.projectedEndOfMonth}
          variant="hero"
          color={forecast.projectedEndOfMonth < 0 ? theme.expense : theme.text}
          style={{ marginTop: 4 }}
        />
        <View style={[styles.between, { marginTop: space.md }]}>
          <AppText variant="caption" muted>
            {t.dashboard.dailyBudget}
          </AppText>
          <Amount value={forecast.dailyBudget} color={theme.accentText} />
        </View>
        {forecast.alerts.length ? (
          <View style={[styles.alert, { backgroundColor: theme.warning + '1F' }]}>
            <Ionicons name="warning-outline" size={16} color={theme.warning} />
            <AppText variant="caption" color={theme.warning}>
              {t.forecast.alerts} · {forecast.alerts.length}
            </AppText>
          </View>
        ) : null}
      </Card>

      {loansSummary.remaining > 0 ? (
        <Card style={{ marginTop: space.md }} onPress={() => router.push('/loans')}>
          <View style={styles.between}>
            <AppText variant="caption" muted>
              {t.loans.entry} · {t.loans.remaining.toLowerCase()}
            </AppText>
            <Ionicons name="chevron-forward" size={16} color={theme.textFaint} />
          </View>
          <Amount value={loansSummary.remaining} currency="MGA" variant="h2" style={{ marginTop: 4 }} />
          {loansSummary.overdue ? (
            <AppText variant="caption" color={theme.expense}>
              {t.loans.status.overdue} · {loansSummary.overdue}
            </AppText>
          ) : null}
        </Card>
      ) : null}

      {activeGoals.length ? (
        <>
          <SectionTitle action={t.common.seeAll} onAction={() => router.push('/goals')}>
            {t.goals.title}
          </SectionTitle>
          <Card style={{ gap: space.md }}>
            {activeGoals.slice(0, 2).map((s) => (
              <View key={s.goal.id} style={{ gap: space.xs }}>
                <View style={styles.between}>
                  <AppText
                    variant="bodyStrong"
                    numberOfLines={1}
                    style={{ flex: 1 }}
                    onPress={() => router.push({ pathname: '/goal', params: { id: s.goal.id } })}
                  >
                    {s.goal.name}
                  </AppText>
                  <AppText variant="caption" muted>
                    {money.format(s.saved, s.goal.currency, { bare: true })} / {money.format(s.goal.targetAmount, s.goal.currency)}
                  </AppText>
                </View>
                <GoalProgress saved={s.saved} remaining={s.remaining} height={6} />
                <AppText variant="caption" color={goalStatusColor(theme, s.status)} numberOfLines={1}>
                  {goalAdvice(s, t, money, today)}
                </AppText>
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionTitle action={t.common.seeAll} onAction={() => router.push('/recurring')}>
        {t.dashboard.upcomingFixed}
      </SectionTitle>
      <Card>
        {upcoming.length === 0 ? (
          <AppText muted>{t.dashboard.noUpcoming}</AppText>
        ) : (
          <>
            {upcoming.slice(0, 4).map((o) => (
              <OccurrenceRow key={`${o.recurring.id}-${o.dueDate}`} occurrence={o} />
            ))}
            {forecast.pending.length ? (
              <View style={[styles.between, { marginTop: space.sm }]}>
                <AppText variant="caption" muted>
                  {t.forecast.pending}
                </AppText>
                <Amount value={-forecast.pendingTotal} color={theme.expense} />
              </View>
            ) : null}
            {forecast.expectedIncome.length ? (
              <View style={[styles.between, { marginTop: space.xs }]}>
                <AppText variant="caption" muted>
                  {t.forecast.expectedIncome}
                </AppText>
                <Amount value={forecast.expectedIncomeTotal} color={theme.income} signed />
              </View>
            ) : null}
          </>
        )}
      </Card>

      {distribution.length ? (
        <>
          <SectionTitle action={t.common.seeAll} onAction={() => router.push('/accounts')}>
            {t.dashboard.byAccount}
          </SectionTitle>
          <Card>
            <StackBar
              parts={distribution.map((d) => ({
                value: d.share,
                color: d.account.color,
              }))}
            />
            <View style={{ marginTop: space.md, gap: space.sm }}>
              {distribution.map((d) => (
                <View key={d.account.id} style={styles.between}>
                  <View
                    style={{
                      flexDirection: 'row',
                      alignItems: 'center',
                      gap: space.sm,
                      flex: 1,
                    }}
                  >
                    <Ionicons name={ACCOUNT_ICONS[d.account.type]} size={16} color={d.account.color} />
                    <AppText numberOfLines={1} style={{ flexShrink: 1 }}>
                      {d.account.name}
                    </AppText>
                    <AppText variant="caption" muted>
                      {t.common.percent(money.number(d.share * 100))}
                    </AppText>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Amount value={d.mainBalance} color={d.mainBalance < 0 ? theme.expense : theme.text} />
                    {d.account.currency !== prefs.currency ? (
                      <AppText variant="caption" muted>
                        {money.format(d.balance, d.account.currency)}
                      </AppText>
                    ) : null}
                  </View>
                </View>
              ))}
            </View>
          </Card>
        </>
      ) : null}

      <SectionTitle action={t.common.seeAll} onAction={() => router.push('/transactions')}>
        {t.dashboard.recent}
      </SectionTitle>
      <Card style={{ paddingVertical: space.xs }}>
        {transactions.length === 0 ? (
          <Empty icon="receipt-outline" text={t.dashboard.noTransactions} />
        ) : (
          transactions.slice(0, 5).map((tx) => (
            <TransactionRow
              key={tx.id}
              tx={tx}
              onPress={() =>
                router.push({
                  pathname: '/transaction',
                  params: { id: tx.id },
                })
              }
            />
          ))
        )}
      </Card>
      {month.expense > 0 ? <MonthCategories /> : null}
    </Screen>
  );
}

function Stat({ icon, color, label, value }: { icon: IconName; color: string; label: string; value: number }) {
  return (
    <Card style={{ flex: 1, gap: space.sm }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
        <Ionicons name={icon} size={14} color={color} />
        <AppText variant="caption" muted numberOfLines={1}>
          {label}
        </AppText>
      </View>
      <Amount value={value} variant="h2" color={color} />
    </Card>
  );
}

/** Spending split of the month, as the coloured bar in the reference design. */
function MonthCategories() {
  const { mainTransactions, today, t } = useApp();
  const totals = new Map<string, number>();
  for (const tx of mainTransactions) {
    if (tx.type !== 'expense' || !tx.date.startsWith(today.slice(0, 7))) continue;
    totals.set(tx.category ?? 'other', (totals.get(tx.category ?? 'other') ?? 0) + tx.amount);
  }
  const parts = [...totals].sort((a, b) => b[1] - a[1]).map(([k, v]) => ({ key: k, value: v, color: findCategory(k).color }));
  return (
    <Card style={{ marginTop: space.md, gap: space.md }}>
      <AppText variant="caption" muted>
        {t.analytics.categories}
      </AppText>
      <StackBar parts={parts} height={12} />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space.md }}>
        {parts.slice(0, 5).map((p) => (
          <View key={p.key} style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <View
              style={{
                width: 8,
                height: 8,
                borderRadius: 4,
                backgroundColor: p.color,
              }}
            />
            <AppText variant="caption" muted>
              {t.categories[p.key]}
            </AppText>
          </View>
        ))}
      </View>
    </Card>
  );
}

const styles = StyleSheet.create({
  top: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.sm,
    marginTop: space.md,
  },
  badge: {
    position: 'absolute',
    top: 6,
    right: 8,
    width: 8,
    height: 8,
    borderRadius: 4,
  },
  row2: { flexDirection: 'row', gap: space.md },
  between: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: space.sm,
  },
  alert: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginTop: space.md,
    padding: space.sm,
    borderRadius: 10,
  },
});
