import { useRouter } from 'expo-router';
import { useMemo, useState } from 'react';
import { View } from 'react-native';
import { loanStates, summarizeLoans } from '../domain/loans';
import { useApp } from '../state/AppProvider';
import { AppText, BigAmount, Card, Divider, Empty, IconButton, Screen, SectionTitle } from '../ui/components';
import { AmountLine, LoanProgress, LoanRow } from '../ui/loans';
import { space } from '../ui/theme';

/** Every client at a glance: totals lent, interest, repaid, left, then one row per loan. */
export default function Loans() {
  const { t, theme, today, loans, loanRepayments, money } = useApp();
  const router = useRouter();
  const [showRepaid, setShowRepaid] = useState(false);
  const states = useMemo(() => loanStates(loans, loanRepayments, today), [loans, loanRepayments, today]);
  const summary = summarizeLoans(states);
  const open = states.filter((s) => s.status !== 'repaid');
  const repaid = states.filter((s) => s.status === 'repaid');
  const add = () => router.push('/loan-form');
  const row = (s: (typeof states)[number]) => (
    <LoanRow key={s.loan.id} state={s} onPress={() => router.push({ pathname: '/loan', params: { id: s.loan.id } })} />
  );

  return (
    <Screen title={t.loans.title} back right={<IconButton icon="add" label={t.loans.new} onPress={add} />}>
      <AppText variant="caption" muted>
        {t.loans.remaining}
        {states.length ? ` · ${t.loans.clients(states.length)}` : ''}
      </AppText>
      <BigAmount value={summary.remaining} currency="MGA" />

      <Card style={{ marginTop: space.lg, gap: space.md }}>
        <LoanProgress repaid={summary.repaid} remaining={summary.remaining} />
        <AmountLine label={t.loans.principal} value={summary.principal} />
        <AmountLine label={t.loans.interest} value={summary.interest} />
        <Divider />
        <AmountLine label={t.loans.totalDue} value={summary.totalDue} strong />
        <AmountLine label={t.loans.repaid} value={summary.repaid} color={theme.income} />
        <AmountLine label={t.loans.remaining} value={summary.remaining} color={summary.overdue ? theme.expense : undefined} strong />
        {summary.totalDue > 0 ? (
          <AppText variant="caption" muted>
            {t.loans.progress(t.common.percent(money.number((summary.repaid / summary.totalDue) * 100)))}
            {summary.overdue ? ` · ${t.loans.status.overdue} : ${summary.overdue}` : ''}
          </AppText>
        ) : null}
      </Card>

      <SectionTitle>{t.loans.title}</SectionTitle>
      <Card style={{ paddingVertical: space.xs }}>
        {open.length ? (
          open.map((s, i) => (
            <View key={s.loan.id}>
              {i > 0 ? <Divider /> : null}
              {row(s)}
            </View>
          ))
        ) : (
          <Empty icon="people-outline" text={states.length ? t.loans.fullyRepaid : t.loans.empty} action={t.loans.new} onAction={add} />
        )}
      </Card>

      {repaid.length ? (
        <>
          <SectionTitle action={showRepaid ? '−' : `+ ${repaid.length}`} onAction={() => setShowRepaid((v) => !v)}>
            {t.loans.repaidSection}
          </SectionTitle>
          {showRepaid ? <Card style={{ paddingVertical: space.xs }}>{repaid.map(row)}</Card> : null}
        </>
      ) : null}

      <AppText variant="caption" muted style={{ marginTop: space.lg }}>
        {t.loans.separateHint}
      </AppText>
    </Screen>
  );
}
