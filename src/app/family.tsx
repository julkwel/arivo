import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useState } from 'react';
import { Platform, View } from 'react-native';
import { familyDevices, leaveFamily, revokeDevice, type FamilyDevice } from '../services/family';
import { useApp } from '../state/AppProvider';
import { alert } from '../ui/alert';
import { AppText, Button, Card, Divider, ErrorText, ListRow, Screen, SectionTitle } from '../ui/components';
import { agoText, familyErrorText } from '../ui/family';
import { space } from '../ui/theme';

/** Settings › Family sync: create or join a family, or see its state, phones and words. */
export default function FamilyScreen() {
  const { t, db, sync, online, theme } = useApp();
  const router = useRouter();
  const [devices, setDevices] = useState<FamilyDevice[] | null>(null);
  const [devicesError, setDevicesError] = useState<string | null>(null);
  const enabled = !!sync.state?.enabled;

  const loadDevices = useCallback(async () => {
    try {
      setDevices(await familyDevices(db));
      setDevicesError(null);
    } catch (e) {
      setDevicesError(familyErrorText(t, e));
    }
  }, [db, t]);

  useFocusEffect(
    useCallback(() => {
      if (enabled && online) void Promise.resolve().then(loadDevices);
    }, [enabled, online, loadDevices]),
  );

  const revoke = (d: FamilyDevice) => {
    const name = d.name ?? t.family.unnamed;
    alert(t.family.revokeTitle, t.family.revokeConfirm(name), [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.family.revoke,
        style: 'destructive',
        onPress: async () => {
          try {
            await revokeDevice(db, d.id);
            await loadDevices();
          } catch (e) {
            alert(t.common.error, familyErrorText(t, e));
          }
        },
      },
    ]);
  };

  const leave = () =>
    alert(t.family.leave, t.family.leaveConfirm, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.family.leave,
        style: 'destructive',
        onPress: async () => {
          try {
            await leaveFamily(db);
            await sync.refresh();
            setDevices(null);
          } catch (e) {
            console.warn('[arivo] family not left', e);
            alert(t.common.error, t.common.unexpected);
          }
        },
      },
    ]);

  if (!enabled) {
    return (
      <Screen back title={t.family.title}>
        <View style={{ gap: space.lg }}>
          <AppText>{t.family.intro}</AppText>
          <Button label={t.family.create} icon="people-outline" onPress={() => router.push('/family-create')} />
          <Button kind="secondary" label={t.family.join} icon="qr-code-outline" onPress={() => router.push('/family-join')} />
          {Platform.OS === 'web' ? (
            <AppText variant="caption" muted>
              {t.family.webKey}
            </AppText>
          ) : null}
        </View>
      </Screen>
    );
  }

  const { status, state } = sync;
  const statusText =
    status === 'syncing'
      ? t.family.syncing
      : status === 'offline'
        ? t.family.offline
        : status === 'update'
          ? t.family.updateNeeded
          : state?.lastSync
            ? t.family.synced(agoText(t, state.lastSync))
            : t.family.never;
  const errorText = status === 'error' && sync.error ? (t.family.errors[sync.error] ?? t.family.errors.unexpected) : null;

  return (
    <Screen back title={t.family.title}>
      <SectionTitle>{t.family.status}</SectionTitle>
      <Card style={{ gap: space.sm, marginBottom: space.lg }}>
        <AppText color={status === 'update' ? theme.warning : undefined}>{statusText}</AppText>
        {errorText ? <ErrorText>{errorText}</ErrorText> : null}
        <Button kind="secondary" icon="sync-outline" label={t.family.syncNow} loading={status === 'syncing'} onPress={() => void sync.syncNow()} />
      </Card>

      <Card style={{ paddingVertical: space.xs, marginBottom: space.lg }}>
        <ListRow icon="qr-code-outline" label={t.family.addDevice} onPress={() => router.push('/family-invite')} />
        <Divider />
        <ListRow icon="key-outline" label={t.family.showWords} onPress={() => router.push('/family-words')} />
      </Card>

      <SectionTitle>{t.family.devices}</SectionTitle>
      <Card style={{ gap: space.sm, marginBottom: space.lg }}>
        {devicesError ? <ErrorText>{devicesError}</ErrorText> : null}
        {!devices && !devicesError ? <AppText muted>{online === false ? t.family.offline : '…'}</AppText> : null}
        {devices?.map((d, i) => (
          <View key={d.id}>
            {i > 0 ? <Divider /> : null}
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.xs }}>
              <View style={{ flex: 1 }}>
                <AppText variant="bodyStrong" color={d.revoked ? theme.textFaint : undefined}>
                  {d.name ?? t.family.unnamed}
                  {d.current ? ` · ${t.family.thisDevice}` : ''}
                </AppText>
                <AppText variant="caption" muted>
                  {d.revoked ? t.family.revokedLabel : d.lastSeen ? t.family.lastSeen(agoText(t, d.lastSeen)) : ''}
                </AppText>
              </View>
              {!d.current && !d.revoked ? <Button kind="ghost" label={t.family.revoke} onPress={() => revoke(d)} /> : null}
            </View>
          </View>
        ))}
      </Card>

      <Button kind="danger" label={t.family.leave} onPress={leave} />
    </Screen>
  );
}
