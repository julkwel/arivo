import { useLocalSearchParams, useRouter } from 'expo-router';
import { createCreditRecurring } from '../db/repository';
import { bankGap, creditRecurring, creditState } from '../domain/credit';
import { formatDate } from '../i18n';
import { useApp } from '../state/AppProvider';
import { AppText, BigAmount, Button, Card, Divider, IconButton, ListRow, Screen, SectionTitle } from '../ui/components';
import { EarlyRepaymentCard, PayoffCard, ScheduleTable, TextLine, usePercent } from '../ui/credits';
import { AmountLine, LoanProgress } from '../ui/loans';
import { space } from '../ui/theme';

/** One bank credit: where it stands today, its real rate, the gap with the bank and its real cost. */
export default function CreditDetail() {
  const { t, theme, lang, today, credits, recurrings, accounts, money, mutate } = useApp();
  const router = useRouter();
  const percent = usePercent();
  const { id } = useLocalSearchParams<{ id: string }>();
  const credit = credits.find((c) => c.id === Number(id));

  if (!credit) {
    return (
      <Screen back title={t.credits.title}>
        {null}
      </Screen>
    );
  }
  const state = creditState(credit, today);
  const gap = bankGap(state);
  const months = money.number(state.deferral, Number.isInteger(state.deferral) ? 0 : 1);
  const fmt = (v: number) => money.format(v, credit.currency);
  const recurring = recurrings.find((r) => r.id === credit.recurringId);
  const addRecurring = async () => {
    // Paid from a bank account by default; the user changes it in the recurring.
    const open = accounts.filter((a) => !a.archived);
    const account = open.find((a) => a.type === 'bank') ?? open[0];
    const draft = creditRecurring(credit, today, account?.id ?? null, t.credits.recurringName(credit.bank));
    if (draft) await mutate((db) => createCreditRecurring(db, credit.id, draft));
  };

  return (
    <Screen
      back
      title={credit.bank}
      right={
        <IconButton
          icon="create-outline"
          label={t.credits.edit}
          onPress={() => router.push({ pathname: '/credit-form', params: { id: credit.id } })}
        />
      }
    >
      <AppText variant="caption" muted>
        {t.credits.remaining}
      </AppText>
      <BigAmount value={state.remaining} currency={credit.currency} color={state.done ? theme.income : undefined} />
      <AppText variant="caption" muted>
        {state.done
          ? t.credits.done
          : `${state.nextDueDate ? t.credits.nextPayment(formatDate(state.nextDueDate, lang)) : ''} · ${t.credits.endsOn(formatDate(credit.lastPaymentDate, lang))}`}
      </AppText>

      {!state.rate ? (
        <Card style={{ marginTop: space.lg }}>
          <AppText color={theme.expense}>{t.credits.noRate}</AppText>
        </Card>
      ) : (
        <>
          <Card style={{ marginTop: space.lg, gap: space.md }}>
            <LoanProgress repaid={state.capitalRepaid} remaining={credit.principal - state.capitalRepaid} />
            <AppText variant="caption" muted>
              {t.credits.paidCount(state.paid, state.n)} · {percent(state.progress * 100, 0)}
            </AppText>
            <AmountLine label={t.credits.capitalRepaid} value={state.capitalRepaid} color={theme.income} />
            <AmountLine label={t.credits.interestPaid} value={state.interestPaid} />
            <Divider />
            <AmountLine label={t.credits.remaining} value={state.remaining} strong />
            <AmountLine label={t.credits.remainingToPay} value={state.remainingToPay} />
          </Card>

          <SectionTitle>{t.credits.rateSection}</SectionTitle>
          <Card style={{ gap: space.md }}>
            <TextLine label={t.credits.realRate} value={percent(state.rate.annual)} strong />
            <TextLine label={t.credits.apr} value={percent(state.rate.apr)} />
            {credit.annualRate != null ? (
              <>
                <Divider />
                <TextLine label={t.credits.announcedRate} value={percent(credit.annualRate)} />
                {state.announcedPayment != null ? <AmountLine label={t.credits.announcedPayment} value={state.announcedPayment} /> : null}
                {state.feesPerMonth != null && state.feesPerMonth > 0 ? (
                  <TextLine label={t.credits.feesPerMonth} value={t.credits.perMonth(fmt(state.feesPerMonth))} color={theme.expense} />
                ) : null}
              </>
            ) : null}
            {state.deferral > 0 ? (
              <>
                <Divider />
                <AmountLine label={t.credits.deferralInterest} value={state.deferralInterest} />
                <AppText variant="caption" muted>
                  {credit.deferralCapitalized ? t.credits.deferralCapitalizedNote(months) : t.credits.deferralApartNote(months)}
                </AppText>
              </>
            ) : null}
            <AppText variant="caption" muted>
              {t.credits.rateHint}
            </AppText>
          </Card>

          {gap ? (
            <>
              <SectionTitle>{t.credits.gapSection}</SectionTitle>
              <Card style={{ gap: space.md }}>
                <AmountLine label={t.credits.bankFigure(formatDate(credit.bankRemainingDate ?? today, lang))} value={gap.bank} />
                <AmountLine label={t.credits.computedFigure} value={gap.computed} />
                <Divider />
                <AmountLine label={t.credits.gap} value={gap.gap} color={gap.gap === 0 ? theme.income : theme.expense} strong />
                <AppText variant="caption">{gap.gap > 0 ? t.credits.gapLower : gap.gap < 0 ? t.credits.gapHigher : t.credits.gapNone}</AppText>
                {gap.gap !== 0 && gap.impliedAnnualRate != null ? (
                  <AppText variant="caption" muted>
                    {t.credits.gapImplied(percent(gap.impliedAnnualRate))}{' '}
                    {gap.impliedFeesPerMonth != null && gap.impliedFeesPerMonth >= 0
                      ? t.credits.gapImpliedFees(fmt(gap.impliedPayment ?? 0), fmt(gap.impliedFeesPerMonth))
                      : t.credits.gapImpliedShort(fmt(gap.impliedPayment ?? 0))}
                  </AppText>
                ) : null}
                {gap.gap > 0 && gap.impliedAnnualRate == null ? (
                  <AppText variant="caption" muted>
                    {t.credits.gapNoRate(fmt(gap.zeroRateBalance))} {t.credits.gapPrepayment(fmt(gap.gap))}
                  </AppText>
                ) : null}
              </Card>
            </>
          ) : null}

          <SectionTitle>{t.credits.costSection}</SectionTitle>
          <Card style={{ gap: space.md }}>
            <AmountLine label={t.credits.borrowed} value={credit.principal} />
            <AmountLine label={t.credits.totalPaid} value={state.totalPaid} />
            <Divider />
            <AmountLine label={t.credits.cost} value={state.cost} color={theme.expense} strong />
            <AppText variant="caption" muted>
              {t.credits.costPercent(percent(state.costRatio * 100, 1))}
            </AppText>
          </Card>

          {recurring || !state.done ? (
            <>
              <SectionTitle>{t.credits.recurringSection}</SectionTitle>
              {recurring ? (
                <Card style={{ paddingVertical: space.xs }}>
                  <ListRow
                    icon="repeat-outline"
                    label={t.credits.recurringOpen(recurring.name)}
                    onPress={() => router.push({ pathname: '/recurring-form', params: { id: recurring.id } })}
                  />
                </Card>
              ) : (
                <Card style={{ gap: space.md }}>
                  <AppText variant="caption" muted>
                    {t.credits.recurringHint}
                  </AppText>
                  <Button label={t.credits.addRecurring} icon="repeat-outline" kind="secondary" onPress={addRecurring} />
                </Card>
              )}
            </>
          ) : null}

          {!state.done ? (
            <>
              <SectionTitle>{t.credits.payoff}</SectionTitle>
              <PayoffCard state={state} />
              <SectionTitle>{t.credits.early}</SectionTitle>
              <EarlyRepaymentCard state={state} />
            </>
          ) : null}

          <SectionTitle>{t.credits.schedule}</SectionTitle>
          <ScheduleTable rows={state.schedule} firstDue={credit.firstPaymentDate} paid={state.paid} />
        </>
      )}

      {credit.note ? (
        <AppText variant="caption" muted style={{ marginTop: space.lg }}>
          {credit.note}
        </AppText>
      ) : null}
    </Screen>
  );
}
