import { useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { hasFamilyData } from '../db/sync';
import { parsePairing, wordsToSeed, type Pairing } from '../domain/sync/crypto';
import { joinFamily, type JoinMode } from '../services/family';
import { useApp } from '../state/AppProvider';
import { alert } from '../ui/alert';
import { AppText, Button, ErrorText, Field, Input, Screen } from '../ui/components';
import { familyErrorText } from '../ui/family';
import { QrScanner } from '../ui/QrScanner';
import { space } from '../ui/theme';

/** Joins a family with a member's QR (scanned or typed) or with the 12 recovery words (docs §6.3, §6.4). */
export default function FamilyJoinScreen() {
  const { t, db, sync, reload } = useApp();
  const router = useRouter();
  const [scanning, setScanning] = useState(true);
  const [code, setCode] = useState('');
  const [words, setWords] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const join = async (pairing: Pairing, mode: JoinMode) => {
    setBusy(true);
    setError(null);
    try {
      await joinFamily(db, pairing, mode);
      await reload();
      await sync.refresh();
      void sync.syncNow();
      router.back();
      alert(t.family.title, t.family.joined);
    } catch (e) {
      console.warn('[arivo] family not joined', e);
      setError(familyErrorText(t, e));
      setBusy(false);
    }
  };

  const start = async (pairing: Pairing | null) => {
    if (!pairing) return setError(t.family.errors.invalid);
    setScanning(false);
    if (!(await hasFamilyData(db))) return join(pairing, 'merge');
    alert(t.family.mergeTitle, t.family.mergeQuestion, [
      { text: t.common.cancel, style: 'cancel' },
      { text: t.family.merge, onPress: () => void join(pairing, 'merge') },
      { text: t.family.replace, style: 'destructive', onPress: () => void join(pairing, 'replace') },
    ]);
  };

  const fromWords = () => {
    const seed = wordsToSeed(words);
    return seed ? { seed, serverUrl: null, invite: null } : null;
  };

  return (
    <Screen back title={t.family.join}>
      <View style={{ gap: space.lg }}>
        {scanning ? (
          <QrScanner
            onScan={(text) => {
              const pairing = parsePairing(text);
              if (pairing) void start(pairing);
              else setError(t.family.errors.wrong_family);
            }}
          />
        ) : (
          <Button kind="secondary" icon="qr-code-outline" label={t.family.scan} onPress={() => setScanning(true)} disabled={busy} />
        )}
        <Field label={t.family.code}>
          <Input value={code} onChangeText={setCode} placeholder={t.family.codePlaceholder} autoCapitalize="none" autoCorrect={false} />
        </Field>
        <Field label={t.family.words}>
          <Input
            value={words}
            onChangeText={setWords}
            placeholder={t.family.wordsPlaceholder}
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="off"
            multiline
          />
        </Field>
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Button
          label={t.family.joinAction}
          loading={busy}
          disabled={!code.trim() && !words.trim()}
          onPress={() => void start(code.trim() ? parsePairing(code) : fromWords())}
        />
        <AppText variant="caption" muted>
          {t.family.intro}
        </AppText>
      </View>
    </Screen>
  );
}
