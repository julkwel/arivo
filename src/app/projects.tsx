import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { projectStates } from '../domain/projects';
import { useApp } from '../state/AppProvider';
import { AppText, Card, Divider, Empty, IconButton, Screen, SectionTitle } from '../ui/components';
import { ProjectRow } from '../ui/projects';
import { space } from '../ui/theme';

/** Every project: ongoing ones first (problems on top), done ones folded. */
export default function Projects() {
  const { t, today, projects, transactions, accounts, fx } = useApp();
  const router = useRouter();
  const [showDone, setShowDone] = useState(false);
  const states = useMemo(() => projectStates(projects, transactions, accounts, today, fx), [projects, transactions, accounts, today, fx]);
  const active = states.filter((s) => !s.project.archived);
  const done = states.filter((s) => s.project.archived);
  const add = () => router.push('/project-form');
  const row = (s: (typeof states)[number], i: number) => (
    <View key={s.project.id}>
      {i > 0 ? <Divider /> : null}
      <ProjectRow state={s} onPress={() => router.push({ pathname: '/project', params: { id: s.project.id } })} />
    </View>
  );

  return (
    <Screen title={t.projects.title} back right={<IconButton icon="add" label={t.projects.new} onPress={add} />}>
      <Card style={{ paddingVertical: space.xs }}>
        {active.length ? active.map(row) : <Empty icon="hammer-outline" text={t.projects.empty} action={t.projects.new} onAction={add} />}
      </Card>

      {done.length ? (
        <>
          <SectionTitle action={showDone ? '−' : `+ ${done.length}`} onAction={() => setShowDone((v) => !v)}>
            {t.projects.doneSection}
          </SectionTitle>
          {showDone ? <Card style={{ paddingVertical: space.xs }}>{done.map(row)}</Card> : null}
        </>
      ) : null}

      <AppText variant="caption" muted style={{ marginTop: space.lg }}>
        {t.projects.hint}
      </AppText>
    </Screen>
  );
}
