import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { resetOccurrence, skipOccurrence } from '../db/repository';
import { findCategory } from '../domain/categories';
import { daysBetween } from '../domain/dates';
import { recurringAmount } from '../domain/recurring';
import type { Occurrence } from '../domain/types';
import { formatDate } from '../i18n';
import { useApp } from '../state/AppProvider';
import { AppText, IconBadge, type IconName } from './components';
import { radius, space } from './theme';
import { alert } from './alert';

export function StatusBadge({ status }: { status: Occurrence['status'] }) {
  const { theme, t } = useApp();
  const color = {
    paid: theme.income,
    skipped: theme.textMuted,
    upcoming: theme.accentText,
    overdue: theme.expense,
  }[status];
  return (
    <View style={[styles.badge, { backgroundColor: color + '22' }]}>
      <AppText variant="label" color={color}>
        {t.status[status]}
      </AppText>
    </View>
  );
}

/** One due date of a recurring expense, with pay / skip / undo actions. */
export function OccurrenceRow({ occurrence: o, actions = true }: { occurrence: Occurrence; actions?: boolean }) {
  const { theme, t, lang, today, mutate, money, fx } = useApp();
  const router = useRouter();
  const cat = findCategory(o.recurring.category);
  const days = daysBetween(today, o.dueDate);
  const unpaid = o.status === 'upcoming' || o.status === 'overdue';

  const skip = () => mutate((db) => skipOccurrence(db, o.recurring.id, o.dueDate));
  const undo = () => {
    if (!o.record) return;
    const run = () => mutate((db) => resetOccurrence(db, o.record!));
    if (o.record.status === 'paid') {
      alert(t.recurring.undo, t.recurring.undoConfirm, [
        { text: t.common.cancel, style: 'cancel' },
        { text: t.common.confirm, style: 'destructive', onPress: run },
      ]);
    } else run();
  };

  return (
    <View style={styles.row}>
      <Pressable
        style={{
          flexDirection: 'row',
          alignItems: 'center',
          gap: space.md,
          flex: 1,
        }}
        onPress={() =>
          router.push({
            pathname: '/recurring-form',
            params: { id: o.recurring.id },
          })
        }
      >
        <IconBadge icon={cat.icon as IconName} color={o.status === 'overdue' ? theme.expense : cat.color} />
        <View style={{ flex: 1, gap: 3 }}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {o.recurring.name}
          </AppText>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
            <StatusBadge status={o.status} />
            <AppText variant="caption" muted numberOfLines={1}>
              {formatDate(o.dueDate, lang, false)}
              {unpaid ? ` · ${t.forecast.inDays(days)}` : ''}
            </AppText>
          </View>
        </View>
      </Pressable>
      <View style={{ alignItems: 'flex-end', gap: 6 }}>
        <AppText variant="bodyStrong" style={{ fontVariant: ['tabular-nums'] }}>
          {money.format(recurringAmount(o.recurring, fx))}
        </AppText>
        {o.recurring.currency !== fx.main ? (
          <AppText variant="caption" muted>
            {money.format(o.recurring.amount, o.recurring.currency)}
          </AppText>
        ) : null}
        {actions ? (
          <View style={{ flexDirection: 'row', gap: space.sm }}>
            {unpaid ? (
              <>
                <SmallButton label={t.recurring.skip} onPress={skip} />
                <SmallButton
                  label={t.recurring.pay}
                  primary
                  onPress={() =>
                    router.push({
                      pathname: '/pay',
                      params: {
                        recurringId: o.recurring.id,
                        dueDate: o.dueDate,
                      },
                    })
                  }
                />
              </>
            ) : (
              <SmallButton label={t.recurring.undo} onPress={undo} />
            )}
          </View>
        ) : null}
      </View>
    </View>
  );
}

function SmallButton({ label, onPress, primary }: { label: string; onPress: () => void; primary?: boolean }) {
  const { theme } = useApp();
  return (
    <Pressable
      accessibilityRole="button"
      onPress={onPress}
      hitSlop={6}
      style={({ pressed }) => [
        styles.small,
        {
          backgroundColor: primary ? theme.accent : theme.surfaceAlt,
          opacity: pressed ? 0.75 : 1,
        },
      ]}
    >
      <AppText variant="label" color={primary ? theme.onAccent : theme.text}>
        {label}
      </AppText>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
  },
  badge: {
    paddingHorizontal: 8,
    paddingVertical: 2,
    borderRadius: radius.pill,
  },
  small: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radius.pill,
  },
});
