import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';
import { daysBetween } from '../domain/dates';
import type { GoalState, GoalStatus } from '../domain/goals';
import type { ISODate } from '../domain/types';
import type { Dictionary } from '../i18n';
import type { MoneyFormat } from '../state/AppProvider';
import { useApp } from '../state/AppProvider';
import type { Theme } from './theme';
import { Amount, AppText, StackBar } from './components';
import { radius, space } from './theme';

export function goalStatusColor(theme: Theme, status: GoalStatus): string {
  return { reached: theme.income, overdue: theme.expense, behind: theme.warning, onTrack: theme.accentText }[status];
}

export function GoalStatusBadge({ status }: { status: GoalStatus }) {
  const { t, theme } = useApp();
  const color = goalStatusColor(theme, status);
  return (
    <View style={[styles.badge, { backgroundColor: color + '1F' }]}>
      <AppText variant="label" color={color}>
        {t.goals.status[status]}
      </AppText>
    </View>
  );
}

/** Saved part in green, what is left in the neutral track. */
export function GoalProgress({ saved, remaining, height = 8 }: { saved: number; remaining: number; height?: number }) {
  const { theme } = useApp();
  return (
    <StackBar
      height={height}
      parts={[
        { value: saved, color: theme.income },
        { value: remaining, color: theme.surfaceAlt },
      ]}
    />
  );
}

/** One line of advice: behind / ahead, what to save per day (unless `withRequired` is false), or what to do now. */
export function goalAdvice(s: GoalState, t: Dictionary, money: MoneyFormat, today: ISODate, withRequired = true): string {
  const fmt = (n: number) => money.format(n, s.goal.currency);
  const required = withRequired ? ` · ${t.goals.requiredShort(fmt(s.requiredDaily))}` : '';
  switch (s.status) {
    case 'reached':
      return s.surplus ? `${t.goals.reached} · ${t.goals.surplus(fmt(s.surplus))}` : t.goals.reached;
    case 'overdue':
      return t.goals.overdueHint(daysBetween(s.goal.targetDate, today), fmt(s.remaining));
    case 'behind':
      return `${t.goals.behind(fmt(-s.gap))}${required}`;
    case 'onTrack':
      if (s.gap > 0) return `${t.goals.ahead(fmt(s.gap))}${required}`;
      return withRequired ? t.goals.requiredShort(fmt(s.requiredDaily)) : t.goals.status.onTrack;
  }
}

/** One goal in a list: name, saved / target, progress and the advice line. */
export function GoalRow({ state, onPress }: { state: GoalState; onPress: () => void }) {
  const { t, theme, money, today } = useApp();
  const { goal } = state;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : goal.archived ? 0.6 : 1 }]}>
      <View style={styles.between}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {goal.name}
          </AppText>
          <AppText variant="caption" muted numberOfLines={1}>
            {money.format(state.saved, goal.currency, { bare: true })} / {money.format(goal.targetAmount, goal.currency)} ·{' '}
            {t.common.percent(money.number(state.progress * 100))}
          </AppText>
        </View>
        <GoalStatusBadge status={state.status} />
        <Ionicons name="chevron-forward" size={16} color={theme.textFaint} />
      </View>
      <GoalProgress saved={state.saved} remaining={state.remaining} height={6} />
      {goal.archived ? null : (
        <AppText variant="caption" color={goalStatusColor(theme, state.status)} numberOfLines={2}>
          {goalAdvice(state, t, money, today)}
        </AppText>
      )}
    </Pressable>
  );
}

/** "Label ........ amount" line of a goal summary. */
export function GoalLine({ label, value, color, strong }: { label: string; value: number; color?: string; strong?: boolean }) {
  return (
    <View style={styles.between}>
      <AppText variant={strong ? 'bodyStrong' : 'body'} muted={!strong} style={{ flex: 1 }}>
        {label}
      </AppText>
      <Amount value={value} currency="MGA" color={color} variant={strong ? 'bodyStrong' : 'body'} />
    </View>
  );
}

const styles = StyleSheet.create({
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  row: { gap: space.sm, paddingVertical: space.md },
  between: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
