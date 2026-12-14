import { useState } from 'react';
import { simulate } from '../domain/credit';
import { parseRate } from '../domain/loans';
import { currencySymbol, parseAmount } from '../domain/money';
import { useApp } from '../state/AppProvider';
import { AppText, BigAmount, Card, Divider, Field, Input, Screen, SectionTitle, SwitchRow } from '../ui/components';
import { ScheduleTable, TextLine, usePercent } from '../ui/credits';
import { AmountLine } from '../ui/loans';
import { space } from '../ui/theme';

const CURRENCY = 'MGA';

/** Whole number typed in a field ("52"), null when empty or invalid. */
const parseCount = (s: string) => (/^\s*\d+\s*$/.test(s) ? Number(s) : null);

/** A credit tried out before signing: payment, real cost and table. Nothing is saved. */
export default function CreditSimulator() {
  const { t, theme, lang } = useApp();
  const percent = usePercent();
  const [principal, setPrincipal] = useState('');
  const [rate, setRate] = useState('');
  const [months, setMonths] = useState('');
  const [deferral, setDeferral] = useState('');
  const [capitalized, setCapitalized] = useState(true);

  const deferralMonths = deferral.trim() ? parseCount(deferral) : 0;
  const sim =
    deferralMonths == null
      ? null
      : simulate({
          principal: parseAmount(principal, CURRENCY, lang) ?? 0,
          annualRate: rate.trim() ? (parseRate(rate) ?? Number.NaN) : Number.NaN,
          months: Math.min(parseCount(months) ?? 0, 600),
          deferral: deferralMonths,
          capitalized,
        });

  return (
    <Screen back title={t.credits.simulator}>
      <AppText variant="caption" muted style={{ marginBottom: space.lg }}>
        {t.credits.simulatorHint}
      </AppText>
      <Field label={t.credits.principal}>
        <Input large value={principal} onChangeText={setPrincipal} keyboardType="number-pad" placeholder="0" suffix={currencySymbol(CURRENCY)} />
      </Field>
      <Field label={t.credits.simRate}>
        <Input value={rate} onChangeText={setRate} keyboardType="decimal-pad" placeholder="0" suffix="%" />
      </Field>
      <Field label={t.credits.simMonths}>
        <Input value={months} onChangeText={setMonths} keyboardType="number-pad" placeholder="12" />
      </Field>
      <Field label={`${t.credits.simDeferral} (${t.common.optional})`}>
        <Input value={deferral} onChangeText={setDeferral} keyboardType="number-pad" placeholder="0" />
      </Field>
      {deferralMonths ? (
        <Card style={{ paddingVertical: space.xs, marginBottom: space.lg }}>
          <SwitchRow label={t.credits.simDeferralCapitalized} value={capitalized} onChange={setCapitalized} />
        </Card>
      ) : null}

      {sim ? (
        <>
          <AppText variant="caption" muted>
            {t.credits.monthlyPayment}
          </AppText>
          <BigAmount value={sim.payment} currency={CURRENCY} />
          <Card style={{ marginTop: space.lg, gap: space.md }}>
            {sim.deferralInterest > 0 ? (
              <AmountLine
                label={capitalized ? t.credits.simDeferralCapitalized : t.credits.simDeferralApart}
                value={sim.deferralInterest}
              />
            ) : null}
            <AmountLine label={t.credits.borrowed} value={sim.base - (capitalized ? sim.deferralInterest : 0)} />
            <AmountLine label={t.credits.totalPaid} value={sim.totalPaid} />
            <Divider />
            <AmountLine label={t.credits.cost} value={sim.cost} color={theme.expense} strong />
            <AppText variant="caption" muted>
              {t.credits.costPercent(percent(sim.costRatio * 100, 1))}
            </AppText>
            <TextLine label={t.credits.apr} value={percent(sim.apr)} />
          </Card>
          <SectionTitle>{t.credits.schedule}</SectionTitle>
          <ScheduleTable rows={sim.schedule} />
        </>
      ) : null}
    </Screen>
  );
}
