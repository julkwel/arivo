import type { ReactNode } from 'react';
import { View } from 'react-native';
import type { Language } from '../i18n';
import { useApp } from '../state/AppProvider';
import { AppText, Button, Field, Screen, Segmented } from './components';
import { CurrencyPicker } from './pickers';
import { space } from './theme';

/** First launch: language and main currency, both changeable later in Settings. */
export function OnboardingGate({ children }: { children: ReactNode }) {
  const { t, lang, prefs, setSetting, setMainCurrency } = useApp();
  if (prefs.onboarded) return <>{children}</>;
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
        label={t.onboarding.start}
        icon="arrow-forward"
        onPress={() => setSetting('onboarded', true)}
        style={{ marginTop: space.lg }}
      />
    </Screen>
  );
}
