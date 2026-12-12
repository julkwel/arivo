import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';
import type { LoanState, LoanStatus } from '../domain/loans';
import { formatDate } from '../i18n';
import { useApp } from '../state/AppProvider';
import type { Theme } from './theme';
import { Amount, AppText, StackBar } from './components';
import { radius, space } from './theme';

export function loanStatusColor(theme: Theme, status: LoanStatus): string {
  return { active: theme.accentText, overdue: theme.expense, repaid: theme.income }[status];
}

export function LoanStatusBadge({ status }: { status: LoanStatus }) {
  const { t, theme } = useApp();
  const color = loanStatusColor(theme, status);
  return (
    <View style={[styles.badge, { backgroundColor: color + '1F' }]}>
      <AppText variant="label" color={color}>
        {t.loans.status[status]}
      </AppText>
    </View>
  );
}

/** Repaid part in green, what is left in the neutral track. */
export function LoanProgress({ repaid, remaining, height = 8 }: { repaid: number; remaining: number; height?: number }) {
  const { theme } = useApp();
  return (
    <StackBar
      height={height}
      parts={[
        { value: repaid, color: theme.income },
        { value: remaining, color: theme.surfaceAlt },
      ]}
    />
  );
}

/** "Label ........ amount" line of a loan summary. */
export function AmountLine({ label, value, color, strong }: { label: string; value: number; color?: string; strong?: boolean }) {
  return (
    <View style={styles.between}>
      <AppText variant={strong ? 'bodyStrong' : 'body'} muted={!strong} style={{ flex: 1 }}>
        {label}
      </AppText>
      <Amount value={value} currency="MGA" color={color} variant={strong ? 'bodyStrong' : 'body'} />
    </View>
  );
}

/** One client in the loans list: name, status, what is left and the progress. */
export function LoanRow({ state, onPress }: { state: LoanState; onPress: () => void }) {
  const { t, theme, lang, money } = useApp();
  const { loan } = state;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
      <View style={styles.between}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {loan.borrower}
          </AppText>
          <AppText variant="caption" muted numberOfLines={1}>
            {money.format(state.totalDue, loan.currency)}
            {loan.dueDate ? ` · ${t.loans.dueOn(formatDate(loan.dueDate, lang))}` : ''}
          </AppText>
        </View>
        <View style={{ alignItems: 'flex-end', gap: 4 }}>
          <Amount
            value={state.remaining}
            currency={loan.currency}
            color={state.status === 'repaid' ? theme.textMuted : state.status === 'overdue' ? theme.expense : theme.text}
          />
          <LoanStatusBadge status={state.status} />
        </View>
        <Ionicons name="chevron-forward" size={16} color={theme.textFaint} />
      </View>
      <LoanProgress repaid={state.repaid} remaining={state.remaining} height={6} />
    </Pressable>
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
