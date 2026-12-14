import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';
import type { CreditState } from '../domain/credit';
import { formatDate } from '../i18n';
import { useApp } from '../state/AppProvider';
import { Amount, AppText } from './components';
import { LoanProgress } from './loans';
import { space } from './theme';

/** "Label ........ value" line with a text value (rates, counts). */
export function TextLine({ label, value, color, strong }: { label: string; value: string; color?: string; strong?: boolean }) {
  return (
    <View style={styles.between}>
      <AppText variant={strong ? 'bodyStrong' : 'body'} muted={!strong} style={{ flex: 1 }}>
        {label}
      </AppText>
      <AppText variant={strong ? 'bodyStrong' : 'body'} color={color}>
        {value}
      </AppText>
    </View>
  );
}

/** A percentage with up to 2 decimals ("7,32 %"). */
export function usePercent() {
  const { t, money } = useApp();
  return (value: number, decimals = 2) => t.common.percent(money.number(value, decimals));
}

/** One credit in the list: bank, what is left, payments made and the capital progress. */
export function CreditRow({ state, onPress }: { state: CreditState; onPress: () => void }) {
  const { t, theme, lang } = useApp();
  const { credit } = state;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
      <View style={styles.between}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {credit.bank}
          </AppText>
          <AppText variant="caption" muted numberOfLines={1}>
            {t.credits.paidCount(state.paid, state.n)} · {t.credits.endsOn(formatDate(credit.lastPaymentDate, lang))}
          </AppText>
        </View>
        <Amount value={state.remaining} currency={credit.currency} color={state.done ? theme.textMuted : theme.text} />
        <Ionicons name="chevron-forward" size={16} color={theme.textFaint} />
      </View>
      <LoanProgress repaid={state.capitalRepaid} remaining={credit.principal - state.capitalRepaid} height={6} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { gap: space.sm, paddingVertical: space.md },
  between: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
