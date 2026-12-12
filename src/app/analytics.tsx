import { useMemo } from 'react';
import { balanceHistory, dailyExpenses, expensesByCategory, fixedVsVariable, monthlyFlows } from '../domain/analytics';
import { findCategory } from '../domain/categories';
import { endOfMonth, lastMonths, startOfMonth } from '../domain/dates';
import { shortMonth } from '../i18n';
import { useApp } from '../state/AppProvider';
import { AppText, Card, Screen } from '../ui/components';
import { BarChart, DonutChart, Legend, LineChart } from '../ui/charts';
import { space } from '../ui/theme';

export default function Analytics() {
  const { t, theme, lang, today, accounts, transactions, mainTransactions, prefs, fx, money } = useApp();
  const months = useMemo(() => lastMonths(today, 6), [today]);
  const labels = months.map((m) => shortMonth(m, lang));
  const scope = { excludeSavings: prefs.excludeSavings };

  const flows = useMemo(() => monthlyFlows(mainTransactions, months), [mainTransactions, months]);
  const categories = useMemo(() => expensesByCategory(mainTransactions, startOfMonth(today), endOfMonth(today)), [mainTransactions, today]);
  const history = useMemo(
    () => balanceHistory(accounts, transactions, months, today, scope, fx),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [accounts, transactions, months, today, prefs.excludeSavings, fx],
  );
  const daily = useMemo(() => dailyExpenses(mainTransactions, today.slice(0, 7)), [mainTransactions, today]);
  const fixed = useMemo(() => fixedVsVariable(mainTransactions, months), [mainTransactions, months]);
  const categoryTotal = categories.reduce((s, c) => s + c.amount, 0);

  // Top 6 categories, the rest grouped as "other".
  const slices = categories.slice(0, 6).map((c) => ({
    label: t.categories[c.category] ?? c.category,
    value: c.amount,
    color: findCategory(c.category).color,
  }));
  const rest = categories.slice(6).reduce((s, c) => s + c.amount, 0);
  if (rest > 0)
    slices.push({
      label: t.categories.other,
      value: rest,
      color: theme.textFaint,
    });

  return (
    <Screen title={t.analytics.title} back>
      <ChartCard title={t.analytics.flows}>
        <BarChart
          labels={labels}
          series={[
            { values: flows.map((f) => f.income), color: theme.income },
            { values: flows.map((f) => f.expense), color: theme.expense },
          ]}
        />
        <Legend
          items={[
            { label: t.types.income, color: theme.income },
            { label: t.types.expense, color: theme.expense },
          ]}
        />
      </ChartCard>

      <ChartCard title={t.analytics.categories}>
        {categoryTotal > 0 ? (
          <DonutChart slices={slices} centerTop={money.format(categoryTotal)} centerBottom={t.types.expense} />
        ) : (
          <AppText muted>{t.analytics.noData}</AppText>
        )}
      </ChartCard>

      <ChartCard title={t.analytics.balance}>
        <LineChart labels={labels} values={history.map((h) => h.balance)} color={theme.accent} />
      </ChartCard>

      <ChartCard title={t.analytics.daily}>
        <BarChart labels={daily.map((_, i) => String(i + 1))} series={[{ values: daily, color: theme.expense }]} />
      </ChartCard>

      <ChartCard title={t.analytics.fixedVariable}>
        <BarChart
          stacked
          labels={labels}
          series={[
            { values: fixed.map((f) => f.fixed), color: theme.transfer },
            { values: fixed.map((f) => f.variable), color: theme.accent },
          ]}
        />
        <Legend
          items={[
            { label: t.analytics.fixed, color: theme.transfer },
            { label: t.analytics.variable, color: theme.accent },
          ]}
        />
      </ChartCard>

      <ChartCard title={t.analytics.savingsRate}>
        <LineChart
          labels={labels}
          values={flows.map((f) => Math.round(f.savingsRate * 100))}
          color={theme.income}
          format={(v) => t.common.percent(money.number(v))}
          axisFormat={(v) => t.common.percent(money.number(v))}
        />
      </ChartCard>
    </Screen>
  );
}

function ChartCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <Card style={{ marginBottom: space.md, gap: space.md }}>
      <AppText variant="bodyStrong">{title}</AppText>
      {children}
    </Card>
  );
}
