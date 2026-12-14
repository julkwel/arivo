import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { bankGap, dueDate, earlyRepayment, payoff, type CreditState, type EarlyMode, type ScheduleRow } from '../domain/credit';
import { currencySymbol, parseAmount, type Currency } from '../domain/money';
import { formatDate } from '../i18n';
import { useApp } from '../state/AppProvider';
import { Amount, AppText, Card, Divider, Field, Input, Segmented } from './components';
import { AmountLine, LoanProgress } from './loans';
import { space } from './theme';

/** "Label ........ value" line with a text value (rates, counts). */
export function TextLine({ label, value, color, strong }: { label: string; value: string; color?: string; strong?: boolean }) {
  return (
    <View style={styles.between}>
      <AppText variant={strong ? 'bodyStrong' : 'body'} muted={!strong} style={{ flex: 1 }}>
        {label}
      </AppText>
      <AppText variant={strong ? 'bodyStrong' : 'body'} color={color}>
        {value}
      </AppText>
    </View>
  );
}

/** A percentage with up to 2 decimals ("7,32 %"). */
export function usePercent() {
  const { t, money } = useApp();
  return (value: number, decimals = 2) => t.common.percent(money.number(value, decimals));
}

/** Penalty rate: "5 %", "2,5 %". */
function usePenaltyRate() {
  const percent = usePercent();
  return (rate: number | null) => percent(rate ?? 0, Number.isInteger(rate) ? 0 : 2);
}

/** One credit in the list: bank, what is left, payments made and the capital progress. */
export function CreditRow({ state, onPress }: { state: CreditState; onPress: () => void }) {
  const { t, theme, lang } = useApp();
  const { credit } = state;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && { opacity: 0.7 }]}>
      <View style={styles.between}>
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {credit.bank}
          </AppText>
          <AppText variant="caption" muted numberOfLines={1}>
            {t.credits.paidCount(state.paid, state.n)} · {t.credits.endsOn(formatDate(credit.lastPaymentDate, lang))}
          </AppText>
        </View>
        <Amount value={state.remaining} currency={credit.currency} color={state.done ? theme.textMuted : theme.text} />
        <Ionicons name="chevron-forward" size={16} color={theme.textFaint} />
      </View>
      <LoanProgress repaid={state.capitalRepaid} remaining={credit.principal - state.capitalRepaid} height={6} />
    </Pressable>
  );
}

/** "06/25" */
const monthYear = (date: string) => `${date.slice(5, 7)}/${date.slice(2, 4)}`;

/** Rows shown before "see all": a year of payments. */
const FIRST_ROWS = 12;

/**
 * Amortization table: interest, capital and what is left, row by row (the payment is fixed:
 * shown above, the last one is interest + capital). With `firstDue` the rows show their
 * month; `paid` greys the payments already made.
 */
export function ScheduleTable({ rows, firstDue, paid = 0 }: { rows: ScheduleRow[]; firstDue?: string; paid?: number }) {
  const { t, theme, money } = useApp();
  const [all, setAll] = useState(false);
  const shown = all ? rows : rows.slice(0, FIRST_ROWS);
  const cell = (text: string, color?: string, strong = false) => (
    <AppText variant="caption" color={color} style={[styles.cell, strong && { fontWeight: '600' }]} numberOfLines={1}>
      {text}
    </AppText>
  );
  return (
    <Card style={{ paddingVertical: space.sm }}>
      {rows.length ? <TextLine label={t.credits.col.payment} value={money.format(rows[0].payment, 'MGA')} /> : null}
      <View style={styles.tableRow}>
        <AppText variant="caption" muted style={styles.first}>
          {t.credits.col.n}
        </AppText>
        {cell(t.credits.col.interest, theme.textMuted)}
        {cell(t.credits.col.principal, theme.textMuted)}
        {cell(t.credits.col.balance, theme.textMuted)}
      </View>
      <Divider />
      {shown.map((r) => {
        const color = r.index <= paid ? theme.textFaint : undefined;
        return (
          <View key={r.index} style={styles.tableRow}>
            <AppText variant="caption" color={color ?? theme.textMuted} style={styles.first} numberOfLines={1}>
              {firstDue ? monthYear(dueDate(firstDue, r.index - 1)) : r.index}
            </AppText>
            {cell(money.number(r.interest), color ?? theme.expense)}
            {cell(money.number(r.principal), color)}
            {cell(money.number(r.balance), color, true)}
          </View>
        );
      })}
      {rows.length > FIRST_ROWS ? (
        <Pressable onPress={() => setAll((v) => !v)} style={{ alignSelf: 'center', padding: space.md }}>
          <AppText color={theme.accentText}>{all ? t.credits.showLess : t.credits.showAll(rows.length)}</AppText>
        </Pressable>
      ) : null}
    </Card>
  );
}

/** What a one-off payment now, or a higher monthly payment, would save on the rest of the credit. */
export function EarlyRepaymentCard({ state }: { state: CreditState }) {
  const { t, theme, lang, money } = useApp();
  const penaltyRate = usePenaltyRate();
  const { credit } = state;
  const [lump, setLump] = useState('');
  const [newPayment, setNewPayment] = useState('');
  const [mode, setMode] = useState<EarlyMode>('shorter');
  const lumpValue = parseAmount(lump, credit.currency, lang) ?? 0;
  const paymentValue = parseAmount(newPayment, credit.currency, lang) ?? 0;
  const res =
    state.rate && (lumpValue > 0 || paymentValue > credit.monthlyPayment)
      ? earlyRepayment({
          balance: state.remaining,
          r: state.rate.monthly,
          payment: credit.monthlyPayment,
          remainingPayments: state.n - state.paid,
          lump: lumpValue,
          newPayment: paymentValue,
          mode,
          penaltyRate: credit.prepaymentPenalty,
        })
      : null;
  const symbol = currencySymbol(credit.currency);
  return (
    <Card style={{ gap: space.xs }}>
      <Field label={t.credits.earlyLump}>
        <Input value={lump} onChangeText={setLump} keyboardType="number-pad" placeholder="0" suffix={symbol} />
      </Field>
      {lumpValue > 0 && !(paymentValue > credit.monthlyPayment) ? (
        <View style={{ marginBottom: space.lg }}>
          <Segmented<EarlyMode>
            value={mode}
            onChange={setMode}
            options={[
              { value: 'shorter', label: t.credits.earlyShorter },
              { value: 'lower', label: t.credits.earlyLower },
            ]}
          />
        </View>
      ) : null}
      <Field label={t.credits.earlyNewPayment}>
        <Input
          value={newPayment}
          onChangeText={setNewPayment}
          keyboardType="number-pad"
          placeholder={money.number(credit.monthlyPayment)}
          suffix={symbol}
        />
      </Field>
      {lumpValue > state.remaining ? (
        <AppText variant="caption" color={theme.expense}>
          {t.credits.earlyTooMuch}
        </AppText>
      ) : null}
      {res ? (
        <View style={{ gap: space.md }}>
          <AmountLine label={t.credits.earlySaved} value={res.interestSaved} color={theme.income} strong={!res.penalty} />
          {res.penalty > 0 ? (
            <>
              <AmountLine label={t.credits.earlyPenalty(penaltyRate(credit.prepaymentPenalty))} value={res.penalty} color={theme.expense} />
              <Divider />
              <AmountLine label={t.credits.earlyNet} value={res.netSaved} color={res.netSaved > 0 ? theme.income : theme.expense} strong />
              <NetVerdict net={res.netSaved} currency={credit.currency} />
            </>
          ) : credit.prepaymentPenalty == null && lumpValue > 0 ? (
            <AppText variant="caption" muted>
              {t.credits.earlyNoPenalty}
            </AppText>
          ) : null}
          {res.payments === 0 ? (
            <AppText variant="caption">{t.credits.earlyCleared}</AppText>
          ) : (
            <>
              <TextLine
                label={t.credits.earlyEnd}
                value={formatDate(dueDate(credit.firstPaymentDate, state.paid + res.payments - 1), lang)}
              />
              <AmountLine label={t.credits.earlyPayment} value={res.payment} />
              {res.paymentsSaved > 0 ? (
                <AppText variant="caption" muted>
                  {t.credits.earlyPaymentsSaved(res.paymentsSaved)}
                </AppText>
              ) : null}
            </>
          )}
        </View>
      ) : null}
      <AppText variant="caption" muted style={{ marginTop: space.sm }}>
        {t.credits.earlyHint}
      </AppText>
    </Card>
  );
}

/** Worth it / not worth it, once the penalty is paid. */
function NetVerdict({ net, currency }: { net: number; currency: Currency }) {
  const { t, theme, money } = useApp();
  return (
    <AppText variant="caption" color={net > 0 ? theme.income : theme.expense}>
      {net > 0
        ? t.credits.earlyWorth(money.format(net, currency))
        : net < 0
          ? t.credits.earlyNotWorth(money.format(-net, currency))
          : t.credits.earlyEven}
    </AppText>
  );
}

/** What clears the credit today: the capital left plus the penalty on it. */
export function PayoffCard({ state }: { state: CreditState }) {
  const { t, theme, lang, money } = useApp();
  const penaltyRate = usePenaltyRate();
  const { credit } = state;
  const p = payoff(state);
  if (!p) return null;
  const gap = bankGap(state);
  // The bank's figure counts only when no payment fell due since its date.
  const bank = gap && gap.paidAtDate === state.paid ? payoff(state, gap.bank) : null;
  return (
    <Card style={{ gap: space.md }}>
      <AmountLine label={t.credits.remaining} value={p.capital} />
      {p.penalty > 0 ? <AmountLine label={t.credits.payoffPenalty(penaltyRate(credit.prepaymentPenalty))} value={p.penalty} color={theme.expense} /> : null}
      <Divider />
      <AmountLine label={t.credits.payoffTotal} value={p.total} strong />
      <AppText variant="caption">{t.credits.payoffInterest(money.format(p.interestSaved, credit.currency))}</AppText>
      {p.penalty > 0 ? (
        <>
          <AmountLine label={t.credits.earlyNet} value={p.netSaved} color={p.netSaved > 0 ? theme.income : theme.expense} strong />
          <NetVerdict net={p.netSaved} currency={credit.currency} />
        </>
      ) : credit.prepaymentPenalty == null ? (
        <AppText variant="caption" muted>
          {t.credits.earlyNoPenalty}
        </AppText>
      ) : null}
      {bank ? (
        <>
          <Divider />
          <AmountLine label={t.credits.payoffBank(formatDate(credit.bankRemainingDate ?? '', lang))} value={bank.total} />
        </>
      ) : null}
      <AppText variant="caption" muted>
        {t.credits.payoffHint}
      </AppText>
    </Card>
  );
}

const styles = StyleSheet.create({
  tableRow: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 3 },
  first: { width: 44 },
  cell: { flex: 1, textAlign: 'right' },
  row: { gap: space.sm, paddingVertical: space.md },
  between: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
