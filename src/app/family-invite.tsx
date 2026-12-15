import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { inviteDevice } from '../services/family';
import { useApp } from '../state/AppProvider';
import { AppText, Button, ErrorText, Input, Screen } from '../ui/components';
import { familyErrorText } from '../ui/family';
import { QrCode } from '../ui/QrCode';
import { space } from '../ui/theme';

/** Shows the one-time QR that adds a phone to the family (docs §6.3). */
export default function FamilyInviteScreen() {
  const { t, db, theme } = useApp();
  const [invite, setInvite] = useState<{ payload: string; expiresAt: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [expired, setExpired] = useState(false);

  const load = useCallback(async () => {
    setError(null);
    setExpired(false);
    setInvite(null);
    try {
      setInvite(await inviteDevice(db));
    } catch (e) {
      console.warn('[arivo] invitation not created', e);
      setError(familyErrorText(t, e));
    }
  }, [db, t]);

  useEffect(() => {
    void Promise.resolve().then(load);
  }, [load]);

  // The QR holds the family key: it goes away when the invitation expires.
  useEffect(() => {
    if (!invite) return;
    const left = Date.parse(invite.expiresAt) - Date.now();
    const timer = setTimeout(() => setExpired(true), Math.max(0, Number.isFinite(left) ? left : 10 * 60_000));
    return () => clearTimeout(timer);
  }, [invite]);

  return (
    <Screen back title={t.family.addDevice}>
      <View style={{ gap: space.lg }}>
        {error ? (
          <>
            <ErrorText>{error}</ErrorText>
            <Button label={t.family.newInvite} onPress={load} />
          </>
        ) : expired ? (
          <>
            <AppText muted>{t.family.inviteExpired}</AppText>
            <Button label={t.family.newInvite} onPress={load} />
          </>
        ) : invite ? (
          <>
            <AppText muted>{t.family.inviteHint}</AppText>
            <QrCode value={invite.payload} size={260} />
            <AppText variant="caption" color={theme.warning}>
              {t.family.inviteSecret}
            </AppText>
            <AppText variant="caption" muted>
              {t.family.inviteCode}
            </AppText>
            <Input value={invite.payload} editable={false} selectTextOnFocus multiline />
          </>
        ) : (
          <ActivityIndicator color={theme.accent} />
        )}
      </View>
    </Screen>
  );
}
