import { View } from 'react-native';
import { ago } from '../domain/sync/family';
import type { Dictionary } from '../i18n';
import { SyncApiError } from '../services/syncApi';
import { useApp } from '../state/AppProvider';
import { AppText, Card } from './components';
import { space } from './theme';

/** The message of a failed family action (create, join, invite…). */
export function familyErrorText(t: Dictionary, e: unknown): string {
  const code = e instanceof SyncApiError ? e.code : 'unexpected';
  return t.family.errors[code] ?? (e instanceof SyncApiError && e.status >= 500 ? t.family.errors.server : t.family.errors.unexpected);
}

export function agoText(t: Dictionary, iso: string, nowMs = Date.now()): string {
  const a = ago(iso, nowMs);
  return a.unit === 'now' ? t.family.ago.now : t.family.ago[a.unit](a.n);
}

/** The 12 words in two numbered columns, in reading order down each column. */
export function WordsGrid({ words }: { words: string[] }) {
  const { theme } = useApp();
  const half = Math.ceil(words.length / 2);
  return (
    <Card style={{ flexDirection: 'row', gap: space.lg }}>
      {[words.slice(0, half), words.slice(half)].map((column, c) => (
        <View key={c} style={{ flex: 1, gap: space.sm }}>
          {column.map((w, i) => (
            <View key={w + i} style={{ flexDirection: 'row', gap: space.sm, alignItems: 'baseline' }}>
              <AppText variant="caption" color={theme.textFaint} style={{ width: 22, textAlign: 'right' }}>
                {c * half + i + 1}
              </AppText>
              <AppText variant="bodyStrong">{w}</AppText>
            </View>
          ))}
        </View>
      ))}
    </Card>
  );
}
