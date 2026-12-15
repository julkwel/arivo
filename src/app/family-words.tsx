import { useEffect, useState } from 'react';
import { View } from 'react-native';
import { recoveryWords } from '../services/family';
import { authenticateBiometric } from '../services/security';
import { useApp } from '../state/AppProvider';
import { useLock } from '../state/LockProvider';
import { AppText, ErrorText, Screen } from '../ui/components';
import { WordsGrid } from '../ui/family';
import { PinCheckPad } from '../ui/PinEntry';
import { space } from '../ui/theme';

/** The recovery words, behind the PIN or biometrics like the app lock (docs §6.2). */
export default function FamilyWordsScreen() {
  const { t, lang, prefs } = useApp();
  const lock = useLock();
  const [verified, setVerified] = useState(!lock.enabled);
  const [words, setWords] = useState<string[] | null>(null);
  const [missing, setMissing] = useState(false);

  useEffect(() => {
    if (!verified) return;
    let live = true;
    recoveryWords(lang).then((w) => {
      if (!live) return;
      setWords(w);
      setMissing(!w);
    });
    return () => {
      live = false;
    };
  }, [verified, lang]);

  const biometrics = async () => {
    if (await authenticateBiometric(t.family.showWords, t.common.cancel)) setVerified(true);
  };

  return (
    <Screen back title={t.family.wordsTitle}>
      {!verified ? (
        <View style={{ alignItems: 'center', marginTop: space.xl }}>
          <PinCheckPad prompt={t.family.showWordsPrompt} onSuccess={() => setVerified(true)} onBiometrics={prefs.biometrics ? biometrics : undefined} />
        </View>
      ) : missing ? (
        <ErrorText>{t.family.errors.no_key}</ErrorText>
      ) : words ? (
        <View style={{ gap: space.lg }}>
          <AppText muted>{t.family.wordsHint}</AppText>
          <WordsGrid words={words} />
          <AppText variant="caption" muted>
            {t.family.warningPaper}
          </AppText>
        </View>
      ) : null}
    </Screen>
  );
}
