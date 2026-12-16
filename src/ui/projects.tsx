import Ionicons from '@expo/vector-icons/Ionicons';
import { Pressable, StyleSheet, View } from 'react-native';
import type { Project, ProjectState, ProjectStatus } from '../domain/projects';
import { formatDate, type Dictionary, type Language } from '../i18n';
import type { MoneyFormat } from '../state/AppProvider';
import { useApp } from '../state/AppProvider';
import type { Theme } from './theme';
import { AppText, Chip, StackBar, Wrap } from './components';
import { radius, space } from './theme';

export function projectStatusColor(theme: Theme, status: ProjectStatus): string {
  return { notStarted: theme.textMuted, active: theme.accentText, overdue: theme.warning, overBudget: theme.expense, done: theme.income }[status];
}

export function ProjectStatusBadge({ status }: { status: ProjectStatus }) {
  const { t, theme } = useApp();
  const color = projectStatusColor(theme, status);
  return (
    <View style={[styles.badge, { backgroundColor: color + '1F' }]}>
      <AppText variant="label" color={color}>
        {t.projects.status[status]}
      </AppText>
    </View>
  );
}

/** Spent part against the budget (all red once over); without a budget, nothing to draw. */
export function ProjectProgress({ state, height = 8 }: { state: ProjectState; height?: number }) {
  const { theme } = useApp();
  if (state.remaining == null) return null;
  const over = state.remaining < 0;
  return (
    <StackBar
      height={height}
      parts={[
        { value: state.spent, color: over ? theme.expense : theme.accent },
        { value: Math.max(0, state.remaining), color: theme.surfaceAlt },
      ]}
    />
  );
}

/** Where the project stands in time: "12 d left", "3 d late", "Starts on…", or its period once done. */
export function projectTimeline(s: ProjectState, t: Dictionary, lang: Language): string {
  const { startDate, endDate } = s.project;
  if (s.status === 'notStarted') return t.projects.startsOn(formatDate(startDate, lang));
  if (s.status === 'done' || endDate == null) {
    return endDate ? t.projects.period(formatDate(startDate, lang), formatDate(endDate, lang)) : t.projects.since(formatDate(startDate, lang));
  }
  return s.daysLate > 0 ? t.projects.daysLate(s.daysLate) : t.projects.daysLeft(s.daysLeft ?? 0);
}

/** "spent / budget · 45 %", or the spent amount alone without a budget. */
export function projectSpentLine(s: ProjectState, t: Dictionary, money: MoneyFormat): string {
  const { budget, currency } = s.project;
  if (budget == null) return `${t.projects.spent} ${money.format(s.spent, currency)}`;
  return `${money.format(s.spent, currency, { bare: true })} / ${money.format(budget, currency)} · ${t.common.percent(money.number((s.progress ?? 0) * 100))}`;
}

/** One project in a list: name, spent / budget, status, progress and where it stands in time. */
export function ProjectRow({ state, onPress }: { state: ProjectState; onPress: () => void }) {
  const { t, theme, money, lang } = useApp();
  const { project } = state;
  const late = state.daysLate > 0;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : project.archived ? 0.6 : 1 }]}>
      <View style={styles.between}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {project.name}
          </AppText>
          <AppText variant="caption" muted numberOfLines={1}>
            {projectSpentLine(state, t, money)}
          </AppText>
        </View>
        <ProjectStatusBadge status={state.status} />
        <Ionicons name="chevron-forward" size={16} color={theme.textFaint} />
      </View>
      <ProjectProgress state={state} height={6} />
      <AppText variant="caption" color={late ? theme.warning : theme.textMuted} numberOfLines={1}>
        {projectTimeline(state, t, lang)} · {t.projects.expensesCount(state.count)}
      </AppText>
    </Pressable>
  );
}

/**
 * Project of an expense: none, an ongoing project, or the one it already has (even done).
 * Shows nothing when there is no project to choose.
 */
export function ProjectPicker({ projects, value, onChange }: { projects: Project[]; value: number | null; onChange: (id: number | null) => void }) {
  const { t } = useApp();
  const shown = projects.filter((p) => !p.archived || p.id === value);
  return (
    <Wrap>
      <Chip label={t.projects.none} selected={value == null} onPress={() => onChange(null)} />
      {shown.map((p) => (
        <Chip key={p.id} icon="hammer-outline" label={p.name} selected={value === p.id} onPress={() => onChange(p.id)} />
      ))}
    </Wrap>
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
