import { useState, type ReactNode } from 'react';
import { View } from 'react-native';
import type { Language } from '../i18n';
import { useApp } from '../state/AppProvider';
import { useLock } from '../state/LockProvider';
import { AppText, Button, Field, Screen, Segmented } from './components';
import { PinSetup } from './PinEntry';
import { CurrencyPicker } from './pickers';
import { space } from './theme';

type Step = 'basics' | 'security' | 'pin';

/** First launch: language and main currency, then an optional PIN; all changeable later in Settings. */
export function OnboardingGate({ children }: { children: ReactNode }) {
  const { t, lang, prefs, setSetting, setMainCurrency } = useApp();
  const lock = useLock();
  const [step, setStep] = useState<Step>('basics');
  if (prefs.onboarded) return <>{children}</>;
  const finish = () => setSetting('onboarded', true);

  if (step === 'pin') {
    return (
      <Screen>
        <View style={{ marginTop: space.xxl * 2, alignItems: 'center' }}>
          <PinSetup
            onDone={async (pin) => {
              await lock.setPin(pin);
              await finish();
            }}
          />
        </View>
        <Button label={t.common.cancel} kind="ghost" onPress={() => setStep('security')} style={{ marginTop: space.lg }} />
      </Screen>
    );
  }

  if (step === 'security') {
    return (
      <Screen>
        <View style={{ marginTop: space.xxl * 2, marginBottom: space.xl, gap: space.sm }}>
          <AppText variant="title">{t.onboarding.securityTitle}</AppText>
          <AppText muted>{t.onboarding.securityIntro}</AppText>
        </View>
        <Button label={t.onboarding.createPin} icon="lock-closed" onPress={() => setStep('pin')} />
        <Button label={t.onboarding.later} kind="ghost" onPress={finish} style={{ marginTop: space.md }} />
      </Screen>
    );
  }

  return (
    <Screen>
      <View
        style={{
          marginTop: space.xxl * 2,
          marginBottom: space.xl,
          gap: space.sm,
        }}
      >
        <AppText variant="title">{t.onboarding.welcome}</AppText>
        <AppText muted>{t.onboarding.intro}</AppText>
      </View>
      <Field label={t.onboarding.language}>
        <Segmented<Language>
          value={lang}
          onChange={(v) => setSetting('language', v)}
          options={[
            { value: 'fr', label: t.languageNames.fr },
            { value: 'en', label: t.languageNames.en },
          ]}
        />
      </Field>
      <Field label={t.onboarding.currency} hint={t.onboarding.currencyHint}>
        <CurrencyPicker value={prefs.currency} onChange={setMainCurrency} />
      </Field>
      <Button
        label={lock.enabled ? t.onboarding.start : t.onboarding.next}
        icon="arrow-forward"
        onPress={() => (lock.enabled ? finish() : setStep('security'))}
        style={{ marginTop: space.lg }}
      />
    </Screen>
  );
}
