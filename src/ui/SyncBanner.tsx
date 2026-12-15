import { useRouter } from 'expo-router';
import { View } from 'react-native';
import { serialized } from '../db/serial';
import { dismissConflict, keepConflictPayment } from '../db/sync';
import { formatDate } from '../i18n';
import { useApp } from '../state/AppProvider';
import { AppText, Button, Card } from './components';
import { space } from './theme';

/**
 * Home banner of the family sync: a payment of this phone dropped for a double payment
 * (docs §3.3.2), an app too old to read the family's records, or this phone removed.
 */
export function SyncBanner() {
  const { t, lang, theme, sync, db, reload } = useApp();
  const router = useRouter();
  const conflict = sync.conflicts[0];

  if (conflict) {
    const date = formatDate(conflict.dueDate, lang);
    const settle = async (keep: boolean) => {
      await serialized(db, () => (keep ? keepConflictPayment(db, conflict.id) : dismissConflict(db, conflict.id)));
      await reload();
      await sync.refresh();
      if (keep) sync.schedule();
    };
    return (
      <Card style={{ gap: space.sm, marginBottom: space.lg, borderWidth: 1, borderColor: theme.warning }}>
        <AppText variant="bodyStrong">{t.family.conflictTitle}</AppText>
        <AppText muted>{conflict.payment ? t.family.conflict(conflict.recurringName, date) : t.family.conflictSkip(conflict.recurringName, date)}</AppText>
        <View style={{ flexDirection: 'row', gap: space.sm }}>
          {conflict.payment ? <Button kind="secondary" style={{ flex: 1 }} label={t.family.keepAnyway} onPress={() => void settle(true)} /> : null}
          <Button style={{ flex: 1 }} label={t.family.dismiss} onPress={() => void settle(false)} />
        </View>
      </Card>
    );
  }

  const message =
    sync.status === 'update'
      ? t.family.updateNeeded
      : sync.status === 'error' && (sync.error === 'revoked' || sync.error === 'no_key')
        ? t.family.errors[sync.error]
        : null;
  if (!message) return null;
  return (
    <Card style={{ marginBottom: space.lg, borderWidth: 1, borderColor: theme.warning }} onPress={() => router.push('/family')}>
      <AppText>{message}</AppText>
    </Card>
  );
}
