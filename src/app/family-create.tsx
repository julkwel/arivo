import * as Crypto from 'expo-crypto';
import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { seedToWords } from '../domain/sync/crypto';
import { pickWordsToCheck, sameWord } from '../domain/sync/family';
import { createFamily, newSeed } from '../services/family';
import { useApp } from '../state/AppProvider';
import { AppText, Button, ErrorText, Field, Input, Screen } from '../ui/components';
import { familyErrorText, WordsGrid } from '../ui/family';
import { space } from '../ui/theme';

type Step = 'warning' | 'words' | 'check';

/**
 * Creates a family (docs §6.4): warning, the 12 words, then 3 of them typed back. The family
 * exists on the server only once the words are checked.
 */
export default function FamilyCreateScreen() {
  const { t, lang, db, sync, theme } = useApp();
  const router = useRouter();
  const [seed] = useState(newSeed);
  const words = useMemo(() => seedToWords(seed, lang), [seed, lang]);
  const [asked] = useState(() => pickWordsToCheck((n) => Crypto.getRandomBytes(n)));
  const [step, setStep] = useState<Step>('warning');
  const [typed, setTyped] = useState(['', '', '']);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const create = async () => {
    if (!asked.every((pos, i) => sameWord(words[pos], typed[i]))) return setError(t.family.checkWrong);
    setError(null);
    setBusy(true);
    try {
      await createFamily(db, seed);
      await sync.refresh();
      void sync.syncNow();
      router.back();
    } catch (e) {
      console.warn('[arivo] family not created', e);
      setError(familyErrorText(t, e));
      setBusy(false);
    }
  };

  if (step === 'warning') {
    return (
      <Screen back title={t.family.warningTitle}>
        <View style={{ gap: space.lg }}>
          <AppText>{t.family.warning}</AppText>
          <AppText color={theme.warning}>{t.family.warningPaper}</AppText>
          <Button label={t.family.warningAccept} icon="key-outline" onPress={() => setStep('words')} />
        </View>
      </Screen>
    );
  }

  if (step === 'words') {
    return (
      <Screen back title={t.family.wordsTitle}>
        <View style={{ gap: space.lg }}>
          <AppText muted>{t.family.wordsHint}</AppText>
          <WordsGrid words={words} />
          <Button label={t.family.wordsWritten} onPress={() => setStep('check')} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen back title={t.family.checkTitle}>
      <View style={{ gap: space.md }}>
        <AppText muted>{t.family.checkHint}</AppText>
        {asked.map((pos, i) => (
          <Field key={pos} label={t.family.wordN(pos + 1)}>
            <Input
              value={typed[i]}
              onChangeText={(v) => setTyped((all) => all.map((x, j) => (j === i ? v : x)))}
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="off"
            />
          </Field>
        ))}
        {error ? <ErrorText>{error}</ErrorText> : null}
        <Button label={t.family.checkAction} onPress={create} loading={busy} />
        <Button kind="ghost" label={t.family.back} onPress={() => setStep('words')} disabled={busy} />
      </View>
    </Screen>
  );
}
