import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { findCategory } from '../../domain/categories';
import { addDays, addMonths, endOfMonth, startOfMonth } from '../../domain/dates';
import { monthlyEquivalent, nextUnpaid, occurrencesBetween, recurringAmount } from '../../domain/recurring';
import { formatDate, formatMonth } from '../../i18n';
import { useApp } from '../../state/AppProvider';
import { Amount, AppText, Card, Empty, IconBadge, IconButton, Screen, Segmented, SectionTitle, type IconName } from '../../ui/components';
import { OccurrenceRow } from '../../ui/OccurrenceRow';
import { space } from '../../ui/theme';

export default function RecurringScreen() {
  const { t, theme, lang, today, recurrings, records, fx, money } = useApp();
  const router = useRouter();
  const [tab, setTab] = useState<'schedule' | 'templates'>('schedule');
  const [month, setMonth] = useState(startOfMonth(today));

  const occurrences = useMemo(
    () => occurrencesBetween(recurrings, records, month, endOfMonth(month), today),
    [recurrings, records, month, today],
  );
  // Unpaid occurrences of earlier months, shown on top of the current month.
  const previousOverdue = useMemo(
    () =>
      month === startOfMonth(today)
        ? occurrencesBetween(recurrings, records, '0000-01-01', addDays(month, -1), today).filter((o) => o.status === 'overdue')
        : [],
    [recurrings, records, month, today],
  );
  // Totals are fixed expenses: transfers move money between accounts, they cost nothing.
  const monthlyTotal = recurrings.filter((r) => r.active && r.kind !== 'transfer').reduce((s, r) => s + monthlyEquivalent(r, fx), 0);
  const expenses = occurrences.filter((o) => o.recurring.kind !== 'transfer');
  const monthTotal = expenses.filter((o) => o.status !== 'skipped').reduce((s, o) => s + recurringAmount(o.recurring, fx), 0);
  const monthPaid = expenses.filter((o) => o.status === 'paid').reduce((s, o) => s + recurringAmount(o.recurring, fx), 0);

  return (
    <Screen
      title={t.recurring.title}
      right={<IconButton icon="add" label={t.recurring.new} onPress={() => router.push('/recurring-form')} />}
    >
      <Segmented
        value={tab}
        onChange={setTab}
        options={[
          { value: 'schedule', label: t.recurring.schedule },
          { value: 'templates', label: t.recurring.templates },
        ]}
      />

      {tab === 'schedule' ? (
        <>
          <View style={styles.monthNav}>
            <IconButton icon="chevron-back" label={t.common.previous} onPress={() => setMonth(addMonths(month, -1))} />
            <AppText variant="h2">{formatMonth(month.slice(0, 7), lang)}</AppText>
            <IconButton icon="chevron-forward" label={t.common.next} onPress={() => setMonth(addMonths(month, 1))} />
          </View>
          <Card style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
            <View>
              <AppText variant="caption" muted>
                {t.status.paid}
              </AppText>
              <Amount value={monthPaid} variant="h2" color={theme.income} />
            </View>
            <View style={{ alignItems: 'flex-end' }}>
              <AppText variant="caption" muted>
                {t.common.total}
              </AppText>
              <Amount value={monthTotal} variant="h2" />
            </View>
          </Card>

          {previousOverdue.length ? (
            <>
              <SectionTitle>{t.recurring.overduePrevious}</SectionTitle>
              <Card style={{ paddingVertical: space.xs }}>
                {previousOverdue.map((o) => (
                  <OccurrenceRow key={`${o.recurring.id}-${o.dueDate}`} occurrence={o} />
                ))}
              </Card>
            </>
          ) : null}

          <SectionTitle>{t.recurring.schedule}</SectionTitle>
          <Card style={{ paddingVertical: space.xs }}>
            {occurrences.length === 0 ? (
              <Empty
                icon="calendar-outline"
                text={recurrings.length ? t.recurring.emptySchedule : t.recurring.emptyTemplates}
                action={t.recurring.new}
                onAction={() => router.push('/recurring-form')}
              />
            ) : (
              occurrences.map((o) => <OccurrenceRow key={`${o.recurring.id}-${o.dueDate}`} occurrence={o} />)
            )}
          </Card>
        </>
      ) : (
        <>
          <Card style={{ marginTop: space.lg }}>
            <AppText variant="caption" muted>
              {t.recurring.monthlyTotal}
            </AppText>
            <Amount value={monthlyTotal} variant="hero" />
          </Card>
          <Card style={{ marginTop: space.md, paddingVertical: space.xs }}>
            {recurrings.length === 0 ? (
              <Empty
                icon="repeat-outline"
                text={t.recurring.emptyTemplates}
                action={t.recurring.new}
                onAction={() => router.push('/recurring-form')}
              />
            ) : (
              recurrings.map((r) => {
                const next = nextUnpaid(r, records, today);
                const cat = findCategory(r.category);
                const transfer = r.kind === 'transfer';
                return (
                  <Pressable
                    key={r.id}
                    style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : r.active ? 1 : 0.5 }]}
                    onPress={() =>
                      router.push({
                        pathname: '/recurring-form',
                        params: { id: r.id },
                      })
                    }
                  >
                    <IconBadge
                      icon={transfer ? 'swap-horizontal' : (cat.icon as IconName)}
                      color={transfer ? theme.transfer : cat.color}
                    />
                    <View style={{ flex: 1, gap: 2 }}>
                      <AppText variant="bodyStrong" numberOfLines={1}>
                        {r.name}
                      </AppText>
                      <AppText variant="caption" muted numberOfLines={1}>
                        {transfer ? `${t.recurring.kinds.transfer} · ` : ''}
                        {t.frequencies[r.frequency]}
                        {!r.active
                          ? ` · ${t.recurring.inactive}`
                          : next
                            ? ` · ${t.recurring.next} ${formatDate(next.dueDate, lang, false)}`
                            : ''}
                      </AppText>
                    </View>
                    <View style={{ alignItems: 'flex-end' }}>
                      <AppText variant="bodyStrong">{money.format(r.amount, r.currency)}</AppText>
                      <AppText variant="caption" muted>
                        ≈ {money.format(monthlyEquivalent(r, fx))} {t.recurring.perMonth}
                      </AppText>
                    </View>
                    <Ionicons name="chevron-forward" size={16} color={theme.textFaint} />
                  </Pressable>
                );
              })
            )}
          </Card>
        </>
      )}
    </Screen>
  );
}

const styles = StyleSheet.create({
  monthNav: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginVertical: space.lg,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
  },
});
