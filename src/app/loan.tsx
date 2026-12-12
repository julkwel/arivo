import { useLocalSearchParams, useRouter } from 'expo-router';
import { Pressable, StyleSheet, View } from 'react-native';
import { deleteRepayment } from '../db/repository';
import { loanState, type LoanRepayment } from '../domain/loans';
import { formatDate } from '../i18n';
import { useApp } from '../state/AppProvider';
import { Amount, AppText, BigAmount, Button, Card, Divider, Empty, IconButton, Screen, SectionTitle } from '../ui/components';
import { AmountLine, LoanProgress, LoanStatusBadge, loanStatusColor } from '../ui/loans';
import { space } from '../ui/theme';
import { alert } from '../ui/alert';

/** One client: state of the loan and the history of repayments. */
export default function LoanDetail() {
  const { t, theme, lang, today, loans, loanRepayments, money, mutate } = useApp();
  const router = useRouter();
  const { id } = useLocalSearchParams<{ id: string }>();
  const loan = loans.find((l) => l.id === Number(id));

  if (!loan) {
    return (
      <Screen back title={t.loans.title}>
        {null}
      </Screen>
    );
  }
  const state = loanState(loan, loanRepayments, today);

  const removeRepayment = (r: LoanRepayment) =>
    alert(t.common.delete, t.loans.deleteRepaymentConfirm, [
      { text: t.common.cancel, style: 'cancel' },
      { text: t.common.delete, style: 'destructive', onPress: () => mutate((db) => deleteRepayment(db, r.id)) },
    ]);

  return (
    <Screen
      back
      title={loan.borrower}
      right={
        <IconButton
          icon="create-outline"
          label={t.loans.edit}
          onPress={() => router.push({ pathname: '/loan-form', params: { id: loan.id } })}
        />
      }
    >
      <View style={styles.between}>
        <AppText variant="caption" muted>
          {t.loans.remaining}
        </AppText>
        <LoanStatusBadge status={state.status} />
      </View>
      <BigAmount
        value={state.remaining}
        currency={loan.currency}
        color={state.status === 'overdue' ? theme.expense : state.status === 'repaid' ? theme.income : undefined}
      />
      <AppText variant="caption" muted>
        {t.loans.since(formatDate(loan.startDate, lang))}
        {loan.dueDate ? ` · ${t.loans.dueOn(formatDate(loan.dueDate, lang))}` : ''}
      </AppText>

      <Card style={{ marginTop: space.lg, gap: space.md }}>
        <LoanProgress repaid={state.repaid} remaining={state.remaining} />
        <AppText variant="caption" color={loanStatusColor(theme, state.status)}>
          {state.status === 'repaid' ? t.loans.fullyRepaid : t.loans.progress(t.common.percent(money.number(state.progress * 100)))}
        </AppText>
        <AmountLine label={t.loans.principal} value={state.principal} />
        <AmountLine
          label={`${t.loans.interest} (${t.common.percent(money.number(loan.interestRate, Number.isInteger(loan.interestRate) ? 0 : 2))})`}
          value={state.interest}
        />
        <Divider />
        <AmountLine label={t.loans.totalDue} value={state.totalDue} strong />
        <AmountLine label={t.loans.repaid} value={state.repaid} color={theme.income} />
        <AmountLine label={t.loans.remaining} value={state.remaining} strong />
        {loan.note ? (
          <AppText variant="caption" muted>
            {loan.note}
          </AppText>
        ) : null}
      </Card>

      {state.status !== 'repaid' ? (
        <Button
          label={t.loans.addRepayment}
          icon="add"
          style={{ marginTop: space.lg }}
          onPress={() => router.push({ pathname: '/repayment', params: { loanId: loan.id } })}
        />
      ) : null}

      <SectionTitle>{t.loans.history}</SectionTitle>
      <Card style={{ paddingVertical: space.xs }}>
        {state.repayments.length === 0 ? (
          <Empty icon="cash-outline" text={t.loans.noRepayments} />
        ) : (
          state.repayments.map((r, i) => (
            <View key={r.id}>
              {i > 0 ? <Divider /> : null}
              <Pressable onLongPress={() => removeRepayment(r)} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
                <View style={{ flex: 1, gap: 2 }}>
                  <AppText>{formatDate(r.date, lang)}</AppText>
                  {r.note ? (
                    <AppText variant="caption" muted numberOfLines={1}>
                      {r.note}
                    </AppText>
                  ) : null}
                </View>
                <Amount value={r.amount} currency={loan.currency} color={theme.income} signed />
                <IconButton
                  icon="trash-outline"
                  size={18}
                  color={theme.textMuted}
                  label={t.common.delete}
                  onPress={() => removeRepayment(r)}
                />
              </Pressable>
            </View>
          ))
        )}
      </Card>
    </Screen>
  );
}

const styles = StyleSheet.create({
  between: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: space.sm },
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.md },
});
