import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { goalStates, reservedTotal } from '../domain/goals';
import { useApp } from '../state/AppProvider';
import { AppText, BigAmount, Card, Divider, Empty, IconButton, Screen, SectionTitle } from '../ui/components';
import { GoalRow } from '../ui/goals';
import { space } from '../ui/theme';

/** Every savings goal: money set aside in total, then one row per goal, bought ones apart. */
export default function Goals() {
  const { t, today, goals, goalContributions } = useApp();
  const router = useRouter();
  const [showArchived, setShowArchived] = useState(false);
  const states = useMemo(() => goalStates(goals, goalContributions, today), [goals, goalContributions, today]);
  const active = states.filter((s) => !s.goal.archived);
  const archived = states.filter((s) => s.goal.archived);
  const add = () => router.push('/goal-form');
  const row = (s: (typeof states)[number], i: number) => (
    <View key={s.goal.id}>
      {i > 0 ? <Divider /> : null}
      <GoalRow state={s} onPress={() => router.push({ pathname: '/goal', params: { id: s.goal.id } })} />
    </View>
  );

  return (
    <Screen title={t.goals.title} back right={<IconButton icon="add" label={t.goals.new} onPress={add} />}>
      <AppText variant="caption" muted>
        {t.goals.reserved}
        {active.length ? ` · ${t.goals.count(active.length)}` : ''}
      </AppText>
      <BigAmount value={reservedTotal(states)} currency="MGA" />

      <SectionTitle>{t.goals.entry}</SectionTitle>
      <Card style={{ paddingVertical: space.xs }}>
        {active.length ? active.map(row) : <Empty icon="flag-outline" text={t.goals.empty} action={t.goals.new} onAction={add} />}
      </Card>

      {archived.length ? (
        <>
          <SectionTitle action={showArchived ? '−' : `+ ${archived.length}`} onAction={() => setShowArchived((v) => !v)}>
            {t.goals.archivedSection}
          </SectionTitle>
          {showArchived ? <Card style={{ paddingVertical: space.xs }}>{archived.map(row)}</Card> : null}
        </>
      ) : null}

      <AppText variant="caption" muted style={{ marginTop: space.lg }}>
        {t.goals.separateHint}
      </AppText>
    </Screen>
  );
}
