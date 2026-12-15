import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { amountToInput, currencySymbol, minorFactor, parseAmount } from '../../domain/money';
import { eraseAllData } from '../../db/repository';
import { formatDate } from '../../i18n';
import { SharingUnavailableError, pickBackup, restoreBackup, saveBackup, shareBackup, shareCSV } from '../../services/backup';
import { leaveFamily } from '../../services/family';
import { requestNotificationPermission } from '../../services/notifications';
import { authenticateBiometric, biometricsAvailable } from '../../services/security';
import { useApp } from '../../state/AppProvider';
import { useLock } from '../../state/LockProvider';
import type { LanguageSetting, ThemeSetting } from '../../state/settings';
import { AppText, Card, Divider, Field, Input, ListRow, Screen, Segmented, SectionTitle, SwitchRow } from '../../ui/components';
import { CurrencyPicker, RatesSourceField } from '../../ui/pickers';
import { space } from '../../ui/theme';
import { alert } from '../../ui/alert';

export default function SettingsScreen() {
  const app = useApp();
  const { t, theme, lang, prefs, setSetting, setMainCurrency, db, mutate, fx } = app;
  const router = useRouter();
  const { enabled: pinEnabled, removePin } = useLock();
  const pinOn = !!pinEnabled;
  const [bioAvailable, setBioAvailable] = useState(false);
  // null = not being edited: shows the saved threshold in the current currency and language.
  const [typedThreshold, setTypedThreshold] = useState<string | null>(null);
  const threshold = typedThreshold ?? amountToInput(prefs.lowBudgetThreshold, prefs.currency, lang);

  useEffect(() => {
    biometricsAvailable().then(setBioAvailable);
  }, []);

  const fail = (e: unknown) => {
    if (!(e instanceof SharingUnavailableError)) console.warn('[arivo] settings action failed', e);
    alert(t.common.error, e instanceof SharingUnavailableError ? t.settings.shareUnavailable : t.common.unexpected);
  };

  // Android: the user picks a folder (e.g. Download) and gets a confirmation; web: the browser's own download.
  const downloadBackup = async () => {
    try {
      const name = await saveBackup(db, t.exports.backupFile);
      if (name && Platform.OS !== 'web') alert(t.settings.downloadJson, t.settings.downloadDone(name));
    } catch (e) {
      fail(e);
    }
  };

  const exportCSV = () =>
    shareCSV(
      app,
      t.exports.csvFile,
      {
        header: t.exports.csvHeader,
        type: t.types,
        category: (k) => t.categories[k] ?? k,
      },
      lang,
    ).catch(fail);

  const toggleNotifications = async (on: boolean) => {
    if (on && !(await requestNotificationPermission(t))) {
      alert(t.settings.notifications, t.settings.notificationsDenied);
      return;
    }
    await setSetting('notifications', on);
  };

  // Turning biometrics on needs one successful scan, so a stranger's finger cannot enrol.
  const toggleBiometrics = async (on: boolean) => {
    if (on && !(await authenticateBiometric(t.lock.enableBiometrics, t.common.cancel))) return;
    await setSetting('biometrics', on);
  };

  const restore = async () => {
    try {
      const backup = await pickBackup();
      if (!backup) return;
      const done = () => alert(t.settings.restore, t.settings.restoreDone);
      // In a family the restored content would replace the family's: the user chooses (docs §2.3).
      if (app.sync.state?.enabled) {
        alert(t.settings.restore, t.settings.restoreFamily, [
          { text: t.common.cancel, style: 'cancel' },
          {
            text: t.settings.restoreForFamily,
            style: 'destructive',
            onPress: async () => {
              try {
                await mutate((d) => restoreBackup(d, backup));
                done();
              } catch (e) {
                fail(e);
              }
            },
          },
          {
            text: t.settings.restoreHereOnly,
            onPress: async () => {
              try {
                await leaveFamily(db);
                await mutate((d) => restoreBackup(d, backup));
                await app.sync.refresh();
                done();
              } catch (e) {
                fail(e);
              }
            },
          },
        ]);
        return;
      }
      alert(t.settings.restore, t.settings.restoreConfirm, [
        { text: t.common.cancel, style: 'cancel' },
        {
          text: t.common.confirm,
          style: 'destructive',
          onPress: async () => {
            try {
              await mutate((d) => restoreBackup(d, backup));
              alert(t.settings.restore, t.settings.restoreDone);
            } catch (e) {
              fail(e);
            }
          },
        },
      ]);
    } catch (e) {
      console.warn('[arivo] backup rejected', e);
      alert(t.settings.restore, t.settings.restoreError);
    }
  };

  // Everything lives on the device: erasing here deletes the user's data for good.
  const erase = () =>
    alert(t.settings.erase, t.settings.eraseConfirm, [
      { text: t.common.cancel, style: 'cancel' },
      {
        text: t.settings.eraseAction,
        style: 'destructive',
        onPress: async () => {
          try {
            await removePin();
            // Out of the family first: the erasing stays on this phone (docs §2.3).
            if (app.sync.state?.enabled) await leaveFamily(db);
            await mutate(eraseAllData);
            await app.sync.refresh();
            router.replace('/');
          } catch (e) {
            fail(e);
          }
        },
      },
    ]);

  return (
    <Screen title={t.settings.title}>
      <SectionTitle>{t.settings.appearance}</SectionTitle>
      <Field label={t.settings.theme}>
        <Segmented<ThemeSetting>
          value={prefs.theme}
          onChange={(v) => setSetting('theme', v)}
          options={[
            { value: 'dark', label: t.settings.themeDark },
            { value: 'light', label: t.settings.themeLight },
            { value: 'system', label: t.settings.themeSystem },
          ]}
        />
      </Field>
      <Field label={t.settings.language}>
        <Segmented<LanguageSetting>
          value={prefs.language}
          onChange={(v) => setSetting('language', v)}
          options={[
            { value: 'fr', label: t.languageNames.fr },
            { value: 'en', label: t.languageNames.en },
            { value: 'system', label: t.settings.languageSystem },
          ]}
        />
      </Field>

      <Field label={t.settings.currency} hint={t.settings.currencyHint}>
        <CurrencyPicker value={prefs.currency} onChange={setMainCurrency} />
      </Field>
      <Card style={{ paddingVertical: space.xs, marginBottom: space.lg }}>
        <ListRow
          icon="swap-horizontal-outline"
          label={t.settings.rates}
          value={formatDate(fx.table.date, lang)}
          onPress={() => router.push('/rates')}
        />
      </Card>
      <RatesSourceField />

      <SectionTitle>{t.settings.budget}</SectionTitle>
      <Card style={{ paddingVertical: space.xs }}>
        <SwitchRow
          label={t.settings.excludeSavings}
          hint={t.settings.excludeSavingsHint}
          value={prefs.excludeSavings}
          onChange={(v) => setSetting('excludeSavings', v)}
        />
        <Divider />
        <SwitchRow
          label={t.settings.reserveGoals}
          hint={t.settings.reserveGoalsHint}
          value={prefs.reserveGoals}
          onChange={(v) => setSetting('reserveGoals', v)}
        />
        {/* No local notifications on the web (iPhone PWA). */}
        {Platform.OS !== 'web' ? (
          <>
            <Divider />
            <SwitchRow
              label={t.settings.notifications}
              hint={t.settings.notificationsHint}
              value={prefs.notifications}
              onChange={toggleNotifications}
            />
          </>
        ) : null}
      </Card>
      <Field label={t.settings.lowBudget}>
        <Input
          value={threshold}
          onChangeText={setTypedThreshold}
          onEndEditing={() => {
            const v = parseAmount(threshold, prefs.currency, lang);
            setTypedThreshold(null);
            if (v != null) setSetting('lowBudgetThreshold', v);
          }}
          keyboardType={minorFactor(prefs.currency) > 1 ? 'decimal-pad' : 'number-pad'}
          suffix={currencySymbol(prefs.currency)}
        />
      </Field>

      <SectionTitle>{t.family.title}</SectionTitle>
      <Card style={{ paddingVertical: space.xs, marginBottom: space.lg }}>
        <ListRow
          icon="people-outline"
          label={t.family.title}
          value={app.sync.state?.enabled ? t.family.on : t.family.off}
          onPress={() => router.push('/family')}
        />
      </Card>

      <SectionTitle>{t.settings.security}</SectionTitle>
      <Card style={{ paddingVertical: space.xs }}>
        <ListRow
          icon="keypad-outline"
          label={pinOn ? t.settings.changePin : t.settings.setPin}
          value={pinOn ? t.settings.pinSet : t.settings.pinOff}
          onPress={() =>
            router.push({
              pathname: '/pin',
              params: { mode: pinOn ? 'change' : 'set' },
            })
          }
        />
        {pinOn ? (
          <>
            {Platform.OS !== 'web' ? (
              <>
                <Divider />
                <SwitchRow
                  label={t.settings.biometrics}
                  hint={bioAvailable ? undefined : t.settings.biometricsUnavailable}
                  value={prefs.biometrics && bioAvailable}
                  disabled={!bioAvailable}
                  onChange={toggleBiometrics}
                />
              </>
            ) : null}
            <Divider />
            <ListRow
              icon="lock-open-outline"
              label={t.settings.removePin}
              color={theme.expense}
              onPress={() => router.push({ pathname: '/pin', params: { mode: 'remove' } })}
            />
          </>
        ) : null}
      </Card>
      <AppText variant="caption" muted style={{ marginTop: space.sm }}>
        {Platform.OS === 'web' ? t.settings.pinHintWeb : t.settings.pinHint}
      </AppText>

      <SectionTitle>{t.settings.data}</SectionTitle>
      <Card style={{ paddingVertical: space.xs }}>
        <ListRow icon="download-outline" label={t.settings.downloadJson} onPress={downloadBackup} />
        <Divider />
        {Platform.OS === 'web' ? null : (
          <>
            <ListRow
              icon="share-social-outline"
              label={t.settings.shareJson}
              onPress={() => shareBackup(db, t.exports.backupFile).catch(fail)}
            />
            <Divider />
          </>
        )}
        <ListRow icon="document-text-outline" label={t.settings.exportCsv} onPress={exportCSV} />
        <Divider />
        <ListRow icon="cloud-download-outline" label={t.settings.restore} onPress={restore} />
        <Divider />
        <ListRow icon="trash-outline" label={t.settings.erase} color={theme.expense} onPress={erase} />
      </Card>
      <AppText variant="caption" muted style={{ marginTop: space.xl, textAlign: 'center' }}>
        {t.settings.about}
      </AppText>
    </Screen>
  );
}
