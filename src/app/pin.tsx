import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { setSetting as saveSetting } from '../db/repository';
import { PIN_PATTERN, hashPin, newSalt, verifyPin } from '../services/security';
import { useApp } from '../state/AppProvider';
import { AppText, Button, Screen } from '../ui/components';
import { PinPad } from '../ui/PinPad';
import { space } from '../ui/theme';

type Mode = 'set' | 'change' | 'remove';
type Step = 'current' | 'new' | 'confirm';

/** Sets, changes or removes the PIN. Changing or removing asks for the current PIN first. */
export default function PinScreen() {
  const { t, prefs, mutate } = useApp();
  const router = useRouter();
  const { mode = 'set' } = useLocalSearchParams<{ mode?: Mode }>();
  const [step, setStep] = useState<Step>(mode === 'set' || !prefs.pinHash ? 'new' : 'current');
  const [value, setValue] = useState('');
  const [first, setFirst] = useState('');
  const [error, setError] = useState<string>();

  const prompt = {
    current: t.lock.currentPin,
    new: t.lock.newPin,
    confirm: t.lock.confirmPin,
  }[step];
  const title = mode === 'remove' ? t.settings.removePin : mode === 'change' ? t.settings.changePin : t.settings.setPin;

  const next = async () => {
    setError(undefined);
    if (step === 'current') {
      if (!(await verifyPin(value, prefs.pinSalt, prefs.pinHash))) {
        setValue('');
        return setError(t.lock.wrongPin);
      }
      if (mode === 'remove') {
        await mutate(async (db) => {
          await saveSetting(db, 'pinHash', '');
          await saveSetting(db, 'pinSalt', '');
          await saveSetting(db, 'biometrics', '0');
        });
        return router.back();
      }
      setValue('');
      return setStep('new');
    }
    if (step === 'new') {
      if (!PIN_PATTERN.test(value)) return setError(t.lock.newPin);
      setFirst(value);
      setValue('');
      return setStep('confirm');
    }
    if (value !== first) {
      setValue('');
      setFirst('');
      setStep('new');
      return setError(t.lock.mismatch);
    }
    const salt = newSalt();
    const hash = await hashPin(value, salt);
    await mutate(async (db) => {
      await saveSetting(db, 'pinSalt', salt);
      await saveSetting(db, 'pinHash', hash);
    });
    router.back();
  };

  return (
    <Screen title={title} back>
      <View style={{ alignItems: 'center', gap: space.lg, marginTop: space.xl }}>
        <AppText variant="h2">{prompt}</AppText>
        <PinPad
          value={value}
          onChange={(v) => {
            setValue(v);
            setError(undefined);
          }}
          error={error}
        />
        <Button label={t.common.confirm} onPress={next} disabled={value.length < 4} style={{ alignSelf: 'stretch' }} />
      </View>
    </Screen>
  );
}
