import { useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { deleteContribution, GoalOverdrawnError, setGoalArchived } from '../db/repository';
import { goalState, type GoalContribution } from '../domain/goals';
import { formatDate } from '../i18n';
import { useApp } from '../state/AppProvider';
import { Amount, AppText, BigAmount, Button, Card, Divider, Empty, IconButton, Screen, SectionTitle } from '../ui/components';
import { GoalLine, GoalProgress, GoalStatusBadge, goalAdvice, goalStatusColor } from '../ui/goals';
import { space } from '../ui/theme';
import { alert } from '../ui/alert';

/** One goal: where it stands against the plan, what to save now, and its contributions. */
export default function GoalDetail() {
  const { t, theme, lang, today, goals, goalContributions, accounts, money, mutate } = useApp();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const goal = goals.find((g) => g.id === Number(id));

  if (!goal) {
    return (
      <Screen back title={t.goals.title}>
        {null}
      </Screen>
    );
  }
  const s = goalState(goal, goalContributions, today);
  const fmt = (n: number) => money.format(n, goal.currency);
  const account = accounts.find((a) => a.id === goal.accountId);

  const removeContribution = (c: GoalContribution) =>
    alert(t.common.delete, t.goals.deleteContributionConfirm, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.common.delete,
        style: 'destructive',
        onPress: () =>
          mutate((db) => deleteContribution(db, c.id)).catch((e) =>
            alert(t.common.error, e instanceof GoalOverdrawnError ? t.goals.errors.belowZero : t.common.unexpected),
          ),
      },
    ]);
  const contribute = (mode: 'deposit' | 'withdraw') => router.push({ pathname: '/contribution', params: { goalId: goal.id, mode } });

  return (
    <Screen
      back
      title={goal.name}
      right={
        <IconButton
          icon="create-outline"
          label={t.goals.edit}
          onPress={() => router.push({ pathname: '/goal-form', params: { id: goal.id } })}
        />
      }
    >
      <View style={styles.between}>
        <AppText variant="caption" muted>
          {t.goals.saved}
        </AppText>
        <GoalStatusBadge status={s.status} />
      </View>
      <BigAmount value={s.saved} currency={goal.currency} color={s.status === 'reached' ? theme.income : undefined} />
      <AppText variant="caption" muted>
        {t.goals.forDate(formatDate(goal.targetDate, lang))}
        {s.daysLeft > 0 ? ` · ${t.forecast.inDays(s.daysLeft)}` : ''}
        {account ? ` · ${account.name}` : ''}
      </AppText>

      <Card style={{ marginTop: space.lg, gap: space.md }}>
        <GoalProgress saved={s.saved} remaining={s.remaining} />
        <AppText variant="caption" muted>
          {t.common.percent(money.number(s.progress * 100))} · {t.goals.expected(fmt(s.expectedByToday))}
        </AppText>
        <GoalLine label={t.goals.target} value={goal.targetAmount} />
        <GoalLine label={t.goals.saved} value={s.saved} color={theme.income} />
        <Divider />
        <GoalLine label={t.goals.remaining} value={s.remaining} strong />
      </Card>

      {goal.archived ? null : (
        <Card style={{ marginTop: space.md, gap: space.sm }}>
          <AppText variant="bodyStrong" color={goalStatusColor(theme, s.status)}>
            {goalAdvice(s, t, money, today, false)}
          </AppText>
          {s.status === 'behind' || s.status === 'onTrack' ? (
            <AppText>{t.goals.required(fmt(s.requiredDaily), fmt(s.requiredMonthly))}</AppText>
          ) : null}
          {s.status !== 'reached' ? (
            <AppText variant="caption" muted>
              {s.estimatedDate && s.pace
                ? t.goals.estimate(fmt(Math.round(s.pace)), formatDate(s.estimatedDate, lang))
                : t.goals.noPace}
            </AppText>
          ) : null}
        </Card>
      )}

      {goal.note ? (
        <AppText variant="caption" muted style={{ marginTop: space.md }}>
          {goal.note}
        </AppText>
      ) : null}

      {goal.archived ? (
        <Button
          label={t.goals.reactivate}
          icon="refresh"
          kind="secondary"
          style={{ marginTop: space.lg }}
          onPress={() => mutate((db) => setGoalArchived(db, goal.id, false))}
        />
      ) : (
        <>
          <View style={[styles.buttons, { marginTop: space.lg }]}>
            <Button label={t.goals.deposit} icon="add" style={{ flex: 1 }} onPress={() => contribute('deposit')} />
            {s.saved > 0 ? (
              <Button label={t.goals.withdraw} icon="remove" kind="secondary" style={{ flex: 1 }} onPress={() => contribute('withdraw')} />
            ) : null}
          </View>
          {s.status === 'reached' ? (
            <Button
              label={t.goals.markBought}
              icon="bag-check-outline"
              kind="secondary"
              style={{ marginTop: space.md }}
              onPress={() => mutate((db) => setGoalArchived(db, goal.id, true)).then(() => router.back())}
            />
          ) : null}
        </>
      )}

      <SectionTitle>{t.goals.history}</SectionTitle>
      <Card style={{ paddingVertical: space.xs }}>
        {s.contributions.length === 0 ? (
          <Empty icon="cash-outline" text={t.goals.noContributions} />
        ) : (
          s.contributions.map((c, i) => (
            <View key={c.id}>
              {i > 0 ? <Divider /> : null}
              <Pressable onLongPress={() => removeContribution(c)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText>{formatDate(c.date, lang)}</AppText>
                  {c.note ? (
                    <AppText variant="caption" muted numberOfLines={1}>
                      {c.note}
                    </AppText>
                  ) : null}
                </View>
                <Amount value={c.amount} currency={goal.currency} color={c.amount > 0 ? theme.income : theme.expense} signed />
                <IconButton
                  icon="trash-outline"
                  size={18}
                  color={theme.textMuted}
                  label={t.common.delete}
                  onPress={() => removeContribution(c)}
                />
              </Pressable>
            </View>
          ))
        )}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  buttons: { flexDirection: 'row', gap: space.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
});
