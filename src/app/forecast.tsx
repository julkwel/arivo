import Ionicons from '@expo/vector-icons/Ionicons';
import { useMemo } from 'react';
import { View } from 'react-native';
import { computeForecast, type Alert } from '../domain/forecast';
import { recurringAmount } from '../domain/recurring';
import type { Dictionary } from '../i18n';
import { useApp, type MoneyFormat } from '../state/AppProvider';
import { Amount, AppText, BigAmount, Card, Divider, Screen, SectionTitle, type IconName } from '../ui/components';
import { OccurrenceRow } from '../ui/OccurrenceRow';
import { space } from '../ui/theme';

function alertText(a: Alert, t: Dictionary, money: MoneyFormat): string {
  switch (a.kind) {
    case 'overdue':
      return t.forecast.alertOverdue(a.count, money.format(a.amount));
    case 'dueSoon':
      return t.forecast.alertDueSoon(a.occurrence.recurring.name, t.forecast.inDays(a.days));
    case 'incomeLate':
      return t.forecast.alertIncomeLate(a.occurrence.recurring.name, a.days);
    case 'negativeProjection':
      return t.forecast.alertNegative(money.format(a.amount));
    case 'lowDailyBudget':
      return t.forecast.alertLowBudget(money.format(a.amount));
    case 'negativeAccount':
      return t.forecast.alertNegativeAccount(a.account.name, money.format(a.balance, a.account.currency));
  }
}

const ALERT_ICON: Record<Alert['kind'], IconName> = {
  overdue: 'alert-circle',
  dueSoon: 'time-outline',
  incomeLate: 'hourglass-outline',
  negativeProjection: 'trending-down',
  lowDailyBudget: 'speedometer-outline',
  negativeAccount: 'card-outline',
};

export default function ForecastScreen() {
  const { t, theme, today, prefs, accounts, transactions, recurrings, records, goals, goalContributions, fx, money } = useApp();
  const f = useMemo(
    () =>
      computeForecast({
        accounts,
        transactions,
        recurrings,
        records,
        today,
        scope: { excludeSavings: prefs.excludeSavings },
        lowBudgetThreshold: prefs.lowBudgetThreshold,
        dueSoonDays: 3,
        fx,
        ...(prefs.reserveGoals ? { goals, goalContributions } : {}),
      }),
    [
      accounts,
      transactions,
      recurrings,
      records,
      goals,
      goalContributions,
      today,
      prefs.excludeSavings,
      prefs.lowBudgetThreshold,
      prefs.reserveGoals,
      fx,
    ],
  );

  return (
    <Screen title={t.forecast.title} back>
      <AppText variant="caption" muted>
        {t.forecast.dailyBudget}
      </AppText>
      <BigAmount value={f.dailyBudget} color={theme.accentText} />
      <AppText variant="caption" muted>
        {t.forecast.dailyBudgetHint(f.daysLeft)}
      </AppText>

      <Card style={{ marginTop: space.xl, gap: space.sm }}>
        <Line label={t.forecast.currentBalance} value={f.balance} />
        <Line label={t.forecast.pending} value={-f.pendingTotal} color={theme.expense} />
        {f.expectedIncome.length ? (
          <Line label={t.forecast.expectedIncome} value={f.expectedIncomeTotal} color={theme.income} />
        ) : null}
        <Divider />
        <Line
          label={t.forecast.endOfMonth}
          value={f.projectedEndOfMonth}
          color={f.projectedEndOfMonth < 0 ? theme.expense : theme.text}
          strong
        />
        {f.reserved > 0 ? (
          <>
            <Line label={t.forecast.reserved} value={-f.reserved} color={theme.warning} />
            <Line label={t.forecast.spendable} value={f.projectedEndOfMonth - f.reserved} strong />
          </>
        ) : null}
      </Card>

      <Card
        style={{
          marginTop: space.md,
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.md,
        }}
      >
        <Ionicons name="calendar-outline" size={28} color={theme.accentText} />
        <View style={{ flex: 1 }}>
          <AppText variant="caption" muted>
            {t.forecast.nextPayment}
          </AppText>
          {f.nextPayment ? (
            <AppText variant="bodyStrong">
              {f.nextPayment.recurring.name} · {money.format(recurringAmount(f.nextPayment.recurring, fx))}
            </AppText>
          ) : (
            <AppText>{t.forecast.noPayment}</AppText>
          )}
        </View>
        {f.daysToNextPayment != null ? (
          <AppText variant="h2" color={f.daysToNextPayment < 0 ? theme.expense : theme.text}>
            {t.forecast.inDays(f.daysToNextPayment)}
          </AppText>
        ) : null}
      </Card>

      <SectionTitle>{t.forecast.alerts}</SectionTitle>
      <Card style={{ gap: space.md }}>
        {f.alerts.length === 0 ? (
          <View
            style={{
              flexDirection: 'row',
              gap: space.sm,
              alignItems: 'center',
            }}
          >
            <Ionicons name="checkmark-circle" size={20} color={theme.income} />
            <AppText muted>{t.forecast.noAlerts}</AppText>
          </View>
        ) : (
          f.alerts.map((a, i) => (
            <View
              key={i}
              style={{
                flexDirection: 'row',
                gap: space.sm,
                alignItems: 'center',
              }}
            >
              <Ionicons
                name={ALERT_ICON[a.kind]}
                size={20}
                color={a.kind === 'dueSoon' || a.kind === 'incomeLate' ? theme.warning : theme.expense}
              />
              <AppText style={{ flex: 1 }}>{alertText(a, t, money)}</AppText>
            </View>
          ))
        )}
      </Card>

      {f.pending.length || f.expectedIncome.length ? (
        <>
          <SectionTitle>{t.forecast.schedule}</SectionTitle>
          <Card style={{ paddingVertical: space.xs }}>
            {[...f.pending, ...f.expectedIncome].sort((a, b) => a.dueDate.localeCompare(b.dueDate)).map((o) => (
              <OccurrenceRow key={`${o.recurring.id}-${o.dueDate}`} occurrence={o} />
            ))}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

function Line({ label, value, color, strong }: { label: string; value: number; color?: string; strong?: boolean }) {
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: 'space-between',
        alignItems: 'center',
      }}
    >
      <AppText muted={!strong} variant={strong ? 'bodyStrong' : 'body'}>
        {label}
      </AppText>
      <Amount value={value} color={color} variant={strong ? 'h2' : 'bodyStrong'} />
    </View>
  );
}
