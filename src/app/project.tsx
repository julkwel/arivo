import { useLocalSearchParams, useRouter } from 'expo-router';
import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';
import { setProjectArchived } from '../db/repository';
import { findCategory } from '../domain/categories';
import { expenseGroups, projectState } from '../domain/projects';
import { formatDate } from '../i18n';
import { useApp } from '../state/AppProvider';
import { Amount, AppText, BigAmount, Button, Card, Divider, Empty, IconBadge, IconButton, Screen, SectionTitle, type IconName } from '../ui/components';
import { TransactionRow } from '../ui/pickers';
import { ProjectProgress, ProjectStatusBadge, projectTimeline } from '../ui/projects';
import { space } from '../ui/theme';

/** One project: what is spent against the budget and the time, its expenses, by category. */
export default function ProjectDetail() {
  const { t, theme, lang, today, projects, transactions, accounts, fx, money, mutate } = useApp();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const project = projects.find((p) => p.id === Number(id));

  if (!project) {
    return (
      <Screen back title={t.projects.title}>
        {null}
      </Screen>
    );
  }
  const s = projectState(project, transactions, accounts, today, fx);
  const fmt = (n: number) => money.format(n, project.currency);
  const pct = (n: number) => t.common.percent(money.number(n * 100));
  const over = s.remaining != null && s.remaining < 0;
  const line = (label: string, value: number, color?: string, strong?: boolean) => (
    <View style={styles.between}>
      <AppText variant={strong ? 'bodyStrong' : 'body'} muted={!strong} style={{ flex: 1 }}>
        {label}
      </AppText>
      <Amount value={value} currency={project.currency} color={color} variant={strong ? 'bodyStrong' : 'body'} />
    </View>
  );
  const groups = project.archived ? [] : expenseGroups(transactions, project.id).slice(0, 3);
  const addExpense = () => router.push({ pathname: '/transaction', params: { type: 'expense', projectId: project.id } });

  return (
    <Screen
      back
      title={project.name}
      right={
        <IconButton icon="create-outline" label={t.projects.edit} onPress={() => router.push({ pathname: '/project-form', params: { id: project.id } })} />
      }
    >
      <View style={styles.between}>
        <AppText variant="caption" muted>
          {t.projects.spent}
        </AppText>
        <ProjectStatusBadge status={s.status} />
      </View>
      <BigAmount value={s.spent} currency={project.currency} color={over ? theme.expense : undefined} />
      <AppText variant="caption" color={s.daysLate > 0 ? theme.warning : theme.textMuted}>
        {projectTimeline(s, t, lang)} · {t.projects.expensesCount(s.count)}
      </AppText>

      <Card style={{ marginTop: space.lg, gap: space.md }}>
        {project.budget != null ? (
          <>
            <ProjectProgress state={s} />
            {line(t.projects.budget, project.budget)}
            {line(t.projects.spent, s.spent, over ? theme.expense : undefined)}
            <Divider />
            {over ? (
              <AppText variant="bodyStrong" color={theme.expense}>
                {t.projects.overBy(fmt(-s.remaining!))}
              </AppText>
            ) : (
              line(t.projects.remaining, s.remaining!, undefined, true)
            )}
          </>
        ) : (
          line(t.projects.spent, s.spent, undefined, true)
        )}
        {s.timeProgress != null && s.progress != null && s.status !== 'done' ? (
          <AppText variant="caption" muted>
            {t.projects.timeVsMoney(pct(s.timeProgress), pct(s.progress))}
          </AppText>
        ) : null}
        {s.count > 0 ? (
          <AppText variant="caption" muted>
            {t.projects.monthlyAverage(fmt(s.monthlyAverage))}
          </AppText>
        ) : null}
        {s.projected != null && s.count > 0 ? (
          <AppText variant="caption" color={project.budget != null && s.projected > project.budget ? theme.expense : theme.textMuted}>
            {t.projects.projected(fmt(s.projected))}
          </AppText>
        ) : null}
      </Card>

      {project.note ? (
        <AppText variant="caption" muted style={{ marginTop: space.md }}>
          {project.note}
        </AppText>
      ) : null}

      {project.archived ? (
        <Button
          label={t.projects.reopen}
          icon="refresh"
          kind="secondary"
          style={{ marginTop: space.lg }}
          onPress={() => mutate((db) => setProjectArchived(db, project.id, false))}
        />
      ) : (
        <View style={{ marginTop: space.lg, gap: space.md }}>
          <Button label={t.projects.addExpense} icon="add" onPress={addExpense} />
          <Button
            label={t.projects.finish}
            icon="checkmark-done-outline"
            kind="secondary"
            onPress={() => mutate((db) => setProjectArchived(db, project.id, true)).then(() => router.back())}
          />
        </View>
      )}

      {groups.length ? (
        <>
          <SectionTitle>{t.projects.redo}</SectionTitle>
          <Card style={{ paddingVertical: space.xs }}>
            {groups.map((g, i) => (
              <View key={g.date}>
                {i > 0 ? <Divider /> : null}
                <Pressable
                  onPress={() => router.push({ pathname: '/project-redo', params: { projectId: project.id, date: g.date } })}
                  style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}
                >
                  <Ionicons name="repeat-outline" size={20} color={theme.accentText} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <AppText variant="bodyStrong" numberOfLines={1}>
                      {g.expenses.map((e) => e.note || t.categories[findCategory(e.category).key]).join(' + ')}
                    </AppText>
                    <AppText variant="caption" muted>
                      {t.projects.redoGroup(formatDate(g.date, lang), g.expenses.length)}
                    </AppText>
                  </View>
                  <Ionicons name="chevron-forward" size={16} color={theme.textFaint} />
                </Pressable>
              </View>
            ))}
          </Card>
        </>
      ) : null}

      <SectionTitle>{t.projects.expenses}</SectionTitle>
      <Card style={{ paddingVertical: space.xs }}>
        {s.expenses.length === 0 ? (
          <Empty icon="receipt-outline" text={t.projects.noExpenses} />
        ) : (
          s.expenses.map((tx, i) => (
            <View key={tx.id}>
              {i > 0 ? <Divider /> : null}
              <TransactionRow
                tx={tx}
                onPress={() => router.push({ pathname: '/transaction', params: { id: tx.id } })}
                onLongPress={() => router.push({ pathname: '/transaction', params: { copyOf: tx.id } })}
              />
            </View>
          ))
        )}
      </Card>

      {s.expenses.length ? (
        <AppText variant="caption" muted style={{ marginTop: space.sm }}>
          {t.projects.longPressHint}
        </AppText>
      ) : null}

      {s.byCategory.length > 1 ? (
        <>
          <SectionTitle>{t.projects.byCategory}</SectionTitle>
          <Card style={{ gap: space.md }}>
            {s.byCategory.map((c) => {
              const cat = findCategory(c.category);
              return (
                <View key={cat.key} style={styles.between}>
                  <IconBadge icon={cat.icon as IconName} color={cat.color} size={32} />
                  <AppText style={{ flex: 1 }}>{t.categories[cat.key]}</AppText>
                  <AppText variant="caption" muted>
                    {pct(s.spent > 0 ? c.amount / s.spent : 0)}
                  </AppText>
                  <Amount value={c.amount} currency={project.currency} />
                </View>
              );
            })}
          </Card>
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
});
