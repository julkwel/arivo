import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Alert, View } from 'react-native';
import { useApp } from '../state/AppProvider';
import { useLock } from '../state/LockProvider';
import { Screen } from '../ui/components';
import { PinCheckPad, PinSetup } from '../ui/PinEntry';
import { space } from '../ui/theme';

type Mode = 'set' | 'change' | 'remove';

/** Sets, changes or removes the PIN. Changing or removing asks for the current PIN first. */
export default function PinScreen() {
  const { t } = useApp();
  const lock = useLock();
  const router = useRouter();
  const { mode = 'set' } = useLocalSearchParams<{ mode?: Mode }>();
  const [verified, setVerified] = useState(!lock.enabled);
  const title = mode === 'remove' ? t.settings.removePin : mode === 'change' ? t.settings.changePin : t.settings.setPin;

  const onVerified = async () => {
    if (mode !== 'remove') return setVerified(true);
    try {
      await lock.removePin();
      router.back();
    } catch (e) {
      console.warn('[arivo] PIN not removed', e);
      Alert.alert(t.common.error, t.common.unexpected);
    }
  };

  return (
    <Screen title={title} back>
      <View style={{ alignItems: 'center', marginTop: space.xl }}>
        {verified ? (
          <PinSetup
            onDone={async (pin) => {
              await lock.setPin(pin);
              router.back();
            }}
          />
        ) : (
          <PinCheckPad prompt={t.lock.currentPin} onSuccess={onVerified} />
        )}
      </View>
    </Screen>
  );
}
