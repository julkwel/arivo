import Ionicons from '@expo/vector-icons/Ionicons';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { insertProjectExpenses } from '../db/repository';
import { findCategory } from '../domain/categories';
import { amountToInput, currencySymbol, DEFAULT_CURRENCY, minorFactor, parseAmount, type Currency } from '../domain/money';
import { expenseGroups } from '../domain/projects';
import { duplicateTransaction, normalizeTransaction, validateTransaction } from '../domain/validation';
import { useApp } from '../state/AppProvider';
import { AppText, Button, Card, Divider, ErrorText, Field, Input, Screen } from '../ui/components';
import { DateField } from '../ui/pickers';
import { space } from '../ui/theme';
import { alert } from '../ui/alert';

/**
 * "Do again" the expenses a project had on one day (oil change: oil + filter): each line can
 * be unticked or its amount corrected, then all are saved together, dated as chosen.
 */
export default function ProjectRedo() {
  const { t, theme, lang, today, projects, transactions, accounts, mutate } = useApp();
  const router = useRouter();
  const params = useLocalSearchParams<{ projectId: string; date: string }>();
  const project = projects.find((p) => p.id === Number(params.projectId));
  const group = project ? expenseGroups(transactions, project.id).find((g) => g.date === params.date) : undefined;
  const lines = group?.expenses ?? [];
  const account = (id: number) => accounts.find((a) => a.id === id);
  const currencyOf = (id: number): Currency => account(id)?.currency ?? DEFAULT_CURRENCY;
  // An expense from an archived account cannot be made again from it.
  const usable = (id: number) => !!account(id) && !account(id)!.archived;

  const [checked, setChecked] = useState(() => new Set(lines.filter((l) => usable(l.accountId)).map((l) => l.id)));
  const [amounts, setAmounts] = useState(() => new Map(lines.map((l) => [l.id, amountToInput(l.amount, currencyOf(l.accountId), lang)])));
  const [date, setDate] = useState(today);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  if (!project || !group) {
    return (
      <Screen back title={t.projects.redoTitle}>
        {null}
      </Screen>
    );
  }

  const toggle = (id: number) =>
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const save = async () => {
    const chosen = lines.filter((l) => checked.has(l.id));
    if (!chosen.length) return setError(t.projects.redoNone);
    // Amounts are typed in each account's currency: a foreign amount typed back then is not kept.
    const drafts = chosen.map((l) =>
      normalizeTransaction({
        ...duplicateTransaction(l, date),
        amount: parseAmount(amounts.get(l.id) ?? '', currencyOf(l.accountId), lang) ?? 0,
        originalCurrency: null,
        originalAmount: null,
        rate: null,
        rateDate: null,
      }),
    );
    const problem = drafts.map(validateTransaction).find(Boolean);
    if (problem) return setError(t.transaction.errors[problem]);
    setSaving(true);
    try {
      await mutate((db) => insertProjectExpenses(db, drafts));
      router.back();
    } catch (e) {
      setSaving(false);
      console.warn('[arivo] project expenses not saved', e);
      alert(t.common.error, t.common.unexpected);
    }
  };

  return (
    <Screen back title={t.projects.redoTitle}>
      <AppText variant="caption" muted style={{ marginBottom: space.md }}>
        {project.name} · {t.projects.redoHint}
      </AppText>
      <Card style={{ paddingVertical: space.xs, marginBottom: space.lg }}>
        {lines.map((l, i) => {
          const on = checked.has(l.id);
          const cat = findCategory(l.category);
          const currency = currencyOf(l.accountId);
          return (
            <View key={l.id}>
              {i > 0 ? <Divider /> : null}
              <View style={styles.row}>
                <Pressable
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: on, disabled: !usable(l.accountId) }}
                  disabled={!usable(l.accountId)}
                  onPress={() => toggle(l.id)}
                  style={[styles.row, { flex: 1, opacity: usable(l.accountId) ? 1 : 0.5 }]}
                >
                  <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? theme.accent : theme.textMuted} />
                  <View style={{ flex: 1, gap: 2 }}>
                    <AppText variant="bodyStrong" numberOfLines={1}>
                      {l.note || t.categories[cat.key]}
                    </AppText>
                    <AppText variant="caption" muted numberOfLines={1}>
                      {t.categories[cat.key]} · {account(l.accountId)?.name ?? '—'}
                    </AppText>
                  </View>
                </Pressable>
                <View style={{ width: 130 }}>
                  <Input
                    value={amounts.get(l.id) ?? ''}
                    editable={on}
                    onChangeText={(v) => {
                      setAmounts((prev) => new Map(prev).set(l.id, v));
                      setError(null);
                    }}
                    keyboardType={minorFactor(currency) > 1 ? 'decimal-pad' : 'number-pad'}
                    suffix={currencySymbol(currency)}
                  />
                </View>
              </View>
            </View>
          );
        })}
      </Card>
      <Field label={t.transaction.date}>
        <DateField value={date} onChange={(d) => d && setDate(d)} />
      </Field>
      <ErrorText>{error}</ErrorText>
      <Button label={t.projects.redoSave(checked.size)} onPress={save} loading={saving} />
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space.md, paddingVertical: space.sm },
});
