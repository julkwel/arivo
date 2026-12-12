import Ionicons from '@expo/vector-icons/Ionicons';
import { StyleSheet, View } from 'react-native';
import { rateBetween } from '../domain/fx';
import { CURRENCIES, currencySymbol } from '../domain/money';
import { formatDate, formatDateTime } from '../i18n';
import { useApp } from '../state/AppProvider';
import { AppText, Button, Card, Divider, Screen, SectionTitle } from '../ui/components';
import { RatesSourceField } from '../ui/pickers';
import { space } from '../ui/theme';

/** Enough decimals to read small rates (1 Ar ≈ 0,000 2 €) without noise on big ones. */
const decimalsFor = (rate: number) => (rate >= 100 ? 2 : rate >= 1 ? 4 : 6);

const num = { fontVariant: ['tabular-nums' as const] };

/** Cached exchange rates: market and MCB sources, update dates, manual refresh, value of each currency. */
export default function Rates() {
  const { t, theme, lang, prefs, rates, mcb, fx, money, online, ratesStatus, mcbStatus, refreshRates } = useApp();
  const bundled = rates.source === 'bundled';
  const main = prefs.currency;
  const loading = ratesStatus === 'loading' || mcbStatus === 'loading';
  // Currencies converted with MCB rates; the others come from the market.
  const fromMcb = new Set(fx.table.source === 'mcb' && mcb ? ['MGA', ...mcb.rows.map((r) => r.currency)] : []);

  return (
    <Screen title={t.rates.title} back>
      <RatesSourceField />
      {online === false ? <Banner icon="cloud-offline-outline" text={t.rates.offline} color={theme.warning} /> : null}
      <Button
        label={loading ? t.rates.refreshing : t.rates.refresh}
        icon="refresh"
        kind="secondary"
        loading={loading}
        disabled={loading || online === false}
        onPress={refreshRates}
        style={{ marginTop: space.sm }}
      />

      <SectionTitle>{t.rates.mcb}</SectionTitle>
      <Card style={{ gap: space.sm }}>
        <View style={styles.line}>
          <Ionicons name={mcb ? 'time-outline' : 'cloud-offline-outline'} size={18} color={theme.textMuted} />
          <AppText variant="bodyStrong" style={{ flex: 1 }}>
            {mcb ? t.rates.updated(formatDateTime(mcb.fetchedAt, lang)) : t.rates.mcbNever}
          </AppText>
        </View>
        {mcb ? (
          <AppText variant="caption" muted>
            {t.rates.published(formatDate(mcb.date, lang))}
          </AppText>
        ) : null}
        <AppText variant="caption" muted>
          {t.rates.source(t.rates.sources.mcb)}
        </AppText>
        {mcbStatus === 'error' && online !== false ? (
          <Banner icon="alert-circle-outline" text={t.rates.mcbError} color={theme.expense} />
        ) : null}
        {mcb ? (
          <View style={{ marginTop: space.xs }}>
            <View style={[styles.line, { paddingVertical: space.xs }]}>
              <AppText variant="label" muted style={{ flex: 1 }}>
                {t.rates.currency.toUpperCase()}
              </AppText>
              <AppText variant="label" muted style={styles.cell}>
                {t.rates.buy.toUpperCase()}
              </AppText>
              <AppText variant="label" muted style={styles.cell}>
                {t.rates.sell.toUpperCase()}
              </AppText>
            </View>
            {mcb.rows.map((r) => (
              <View key={r.currency}>
                <Divider />
                <View style={[styles.line, { paddingVertical: space.sm }]}>
                  <AppText variant="bodyStrong" style={{ flex: 1 }}>
                    {t.rates.one(r.currency)}
                  </AppText>
                  <AppText style={[styles.cell, num]}>{money.number(r.buy, 2)}</AppText>
                  <AppText style={[styles.cell, num]}>{money.number(r.sell, 2)}</AppText>
                </View>
              </View>
            ))}
            <AppText variant="caption" muted style={{ marginTop: space.sm }}>
              {t.rates.mcbHint}
            </AppText>
          </View>
        ) : null}
      </Card>

      <SectionTitle>{t.rates.market}</SectionTitle>
      <Card style={{ gap: space.sm }}>
        <View style={styles.line}>
          <Ionicons name={bundled ? 'cloud-offline-outline' : 'time-outline'} size={18} color={theme.textMuted} />
          <AppText variant="bodyStrong" style={{ flex: 1 }}>
            {bundled || !rates.fetchedAt
              ? t.rates.bundled(formatDate(rates.date, lang))
              : t.rates.updated(formatDateTime(rates.fetchedAt, lang))}
          </AppText>
        </View>
        {bundled ? null : (
          <AppText variant="caption" muted>
            {t.rates.published(formatDate(rates.date, lang))}
          </AppText>
        )}
        <AppText variant="caption" muted>
          {t.rates.source(t.rates.sources[rates.source])}
        </AppText>
        {ratesStatus === 'error' && online !== false ? (
          <Banner icon="alert-circle-outline" text={t.rates.error} color={theme.expense} />
        ) : null}
      </Card>

      <SectionTitle>{t.rates.base(`${t.currencies[main]} (${main})`)}</SectionTitle>
      <Card style={{ paddingVertical: space.xs }}>
        {CURRENCIES.filter((c) => c !== main).map((c, i) => {
          const rate = rateBetween(c, main, fx.table);
          const inverse = 1 / rate;
          const marketOnly = fromMcb.size > 0 && !(fromMcb.has(c) && fromMcb.has(main));
          return (
            <View key={c}>
              {i ? <Divider /> : null}
              <View style={[styles.line, { paddingVertical: space.md }]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText variant="bodyStrong">{t.rates.one(c)}</AppText>
                  <AppText variant="caption" muted numberOfLines={1}>
                    {marketOnly ? `${t.currencies[c]} · ${t.rates.fromMarket}` : t.currencies[c]}
                  </AppText>
                </View>
                <View style={{ alignItems: 'flex-end', gap: 2 }}>
                  <AppText variant="bodyStrong" style={num}>
                    {money.number(rate, decimalsFor(rate))} {currencySymbol(main)}
                  </AppText>
                  <AppText variant="caption" muted style={num}>
                    1 {main} = {money.number(inverse, decimalsFor(inverse))} {currencySymbol(c)}
                  </AppText>
                </View>
              </View>
            </View>
          );
        })}
      </Card>
      <AppText variant="caption" muted style={{ marginTop: space.lg }}>
        {t.rates.hint}
      </AppText>
    </Screen>
  );
}

function Banner({ icon, text, color }: { icon: 'cloud-offline-outline' | 'alert-circle-outline'; text: string; color: string }) {
  return (
    <View style={[styles.line, styles.banner, { backgroundColor: color + '1F' }]}>
      <Ionicons name={icon} size={16} color={color} />
      <AppText variant="caption" color={color} style={{ flex: 1 }}>
        {text}
      </AppText>
    </View>
  );
}

const styles = StyleSheet.create({
  line: { flexDirection: 'row', alignItems: 'center', gap: space.sm },
  banner: { padding: space.sm, borderRadius: 10 },
  cell: { width: 96, textAlign: 'right' },
});
