import { useRouter } from 'expo-router';
import { useMemo } from 'react';
import { View } from 'react-native';
import { creditState } from '../domain/credit';
import { useApp } from '../state/AppProvider';
import { AppText, BigAmount, Card, Divider, Empty, IconButton, ListRow, Screen, SectionTitle } from '../ui/components';
import { CreditRow } from '../ui/credits';
import { space } from '../ui/theme';

/** Every bank credit: capital left in total, then one row per credit. */
export default function Credits() {
  const { t, today, credits } = useApp();
  const router = useRouter();
  const states = useMemo(() => credits.map((c) => creditState(c, today)), [credits, today]);
  const remaining = states.reduce((s, c) => s + c.remaining, 0);
  const add = () => router.push('/credit-form');

  return (
    <Screen title={t.credits.title} back right={<IconButton icon="add" label={t.credits.new} onPress={add} />}>
      <AppText variant="caption" muted>
        {t.credits.remaining}
        {states.length ? ` · ${t.credits.count(states.length)}` : ''}
      </AppText>
      <BigAmount value={remaining} currency="MGA" />

      <SectionTitle>{t.credits.entry}</SectionTitle>
      <Card style={{ paddingVertical: space.xs }}>
        {states.length ? (
          states.map((s, i) => (
            <View key={s.credit.id}>
              {i > 0 ? <Divider /> : null}
              <CreditRow state={s} onPress={() => router.push({ pathname: '/credit', params: { id: s.credit.id } })} />
            </View>
          ))
        ) : (
          <Empty icon="business-outline" text={t.credits.empty} action={t.credits.new} onAction={add} actionKind="primary" />
        )}
      </Card>

      <Card style={{ paddingVertical: space.xs, marginTop: space.lg }}>
        <ListRow icon="calculator-outline" label={t.credits.simulator} onPress={() => router.push('/credit-simulator')} />
      </Card>

      <AppText variant="caption" muted style={{ marginTop: space.lg }}>
        {t.credits.separateHint}
      </AppText>
    </Screen>
  );
}
