import Ionicons from '@expo/vector-icons/Ionicons';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { dueDate, earlyRepayment, type CreditState, type EarlyMode, type ScheduleRow } from '../domain/credit';
import { currencySymbol, parseAmount } from '../domain/money';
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
  const percent = usePercent();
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
              <AmountLine label={t.credits.earlyPenalty(percent(credit.prepaymentPenalty ?? 0))} value={-res.penalty} color={theme.expense} />
              <Divider />
              <AmountLine label={t.credits.earlyNet} value={res.netSaved} color={res.netSaved > 0 ? theme.income : theme.expense} strong />
              <AppText variant="caption" color={res.netSaved > 0 ? theme.income : theme.expense}>
                {res.netSaved > 0
                  ? t.credits.earlyWorth(money.format(res.netSaved, credit.currency))
                  : res.netSaved < 0
                    ? t.credits.earlyNotWorth(money.format(-res.netSaved, credit.currency))
                    : t.credits.earlyEven}
              </AppText>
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

const styles = StyleSheet.create({
  tableRow: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 3 },
  first: { width: 44 },
  cell: { flex: 1, textAlign: 'right' },
  row: { gap: space.sm, paddingVertical: space.md },
  between: { flexDirection: 'row', alignItems: 'center', gap: space.md },
});
