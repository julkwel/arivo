import Ionicons from '@expo/vector-icons/Ionicons';
import { useRouter } from 'expo-router';
import { useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { totalBalance } from '../../domain/balances';
import { creditState } from '../../domain/credit';
import { goalStates, reservedTotal } from '../../domain/goals';
import { loanStates, summarizeLoans } from '../../domain/loans';
import { projectStates } from '../../domain/projects';
import type { Account } from '../../domain/types';
import { useApp } from '../../state/AppProvider';
import { Amount, AppText, BigAmount, Card, Empty, IconBadge, IconButton, Screen, SectionTitle } from '../../ui/components';
import { ACCOUNT_ICONS } from '../../ui/pickers';
import { space } from '../../ui/theme';

export default function Accounts() {
  const { t, theme, accounts, balances, prefs, transactions, fx, loans, loanRepayments, goals, goalContributions, credits, projects, today } = useApp();
  const router = useRouter();
  const [showArchived, setShowArchived] = useState(false);
  const active = accounts.filter((a) => !a.archived);
  const archived = accounts.filter((a) => a.archived);
  const total = totalBalance(accounts, balances, { excludeSavings: prefs.excludeSavings }, fx);
  const loansLeft = summarizeLoans(loanStates(loans, loanRepayments, today)).remaining;
  const creditsLeft = credits.reduce((s, c) => s + creditState(c, today).remaining, 0);
  const activeGoals = goals.filter((g) => !g.archived).length;
  const reserved = reservedTotal(goalStates(goals, goalContributions, today));
  const ongoing = projectStates(projects, transactions, accounts, today, fx).filter((s) => !s.project.archived);
  const ongoingSpent = ongoing.reduce((sum, s) => sum + fx.convert(s.spent, s.project.currency), 0);

  const row = (a: Account) => {
    const balance = balances.get(a.id) ?? 0;
    const count = transactions.filter((tx) => tx.accountId === a.id || tx.toAccountId === a.id).length;
    return (
      <Pressable
        key={a.id}
        onPress={() => router.push({ pathname: '/account', params: { id: a.id } })}
        style={({ pressed }) => [styles.row, { opacity: pressed ? 0.7 : a.archived ? 0.55 : 1 }]}
      >
        <IconBadge icon={ACCOUNT_ICONS[a.type]} color={a.color} size={44} />
        <View style={{ flex: 1, gap: 2 }}>
          <AppText variant="bodyStrong" numberOfLines={1}>
            {a.name}
          </AppText>
          <AppText variant="caption" muted>
            {t.accountTypes[a.type]} · {count} {t.accounts.transactions.toLowerCase()}
            {a.currency !== prefs.currency ? ` · ${a.currency}` : ''}
          </AppText>
        </View>
        <Amount value={balance} currency={a.currency} color={balance < 0 ? theme.expense : theme.text} />
        <Pressable
          hitSlop={8}
          onPress={() =>
            router.push({
              pathname: '/transactions',
              params: { accountId: a.id },
            })
          }
        >
          <Ionicons name="list-outline" size={20} color={theme.textMuted} />
        </Pressable>
      </Pressable>
    );
  };

  return (
    <Screen title={t.accounts.title} right={<IconButton icon="add" label={t.accounts.new} onPress={() => router.push('/account')} />}>
      <AppText variant="caption" muted>
        {t.dashboard.totalBalance}
      </AppText>
      <BigAmount value={total} />
      <Card style={{ marginTop: space.lg, paddingVertical: space.xs }}>
        {active.length ? (
          active.map(row)
        ) : (
          <Empty icon="wallet-outline" text={t.dashboard.noAccount} action={t.accounts.new} onAction={() => router.push('/account')} />
        )}
      </Card>
      <SectionTitle>{t.loans.entry}</SectionTitle>
      <Card onPress={() => router.push('/loans')}>
        <View style={styles.row}>
          <IconBadge icon="people-outline" color={theme.accent} size={44} />
          <View style={{ flex: 1, gap: 2 }}>
            <AppText variant="bodyStrong">{t.loans.title}</AppText>
            <AppText variant="caption" muted>
              {loans.length ? `${t.loans.clients(loans.length)} · ${t.loans.remaining.toLowerCase()}` : t.loans.new}
            </AppText>
          </View>
          {loans.length ? <Amount value={loansLeft} currency="MGA" /> : null}
          <Ionicons name="chevron-forward" size={16} color={theme.textFaint} />
        </View>
      </Card>
      <SectionTitle>{t.credits.entry}</SectionTitle>
      <Card onPress={() => router.push('/credits')}>
        <View style={styles.row}>
          <IconBadge icon="business-outline" color={theme.expense} size={44} />
          <View style={{ flex: 1, gap: 2 }}>
            <AppText variant="bodyStrong">{t.credits.title}</AppText>
            <AppText variant="caption" muted>
              {credits.length ? `${t.credits.count(credits.length)} · ${t.credits.remaining.toLowerCase()}` : t.credits.new}
            </AppText>
          </View>
          {credits.length ? <Amount value={creditsLeft} currency="MGA" /> : null}
          <Ionicons name="chevron-forward" size={16} color={theme.textFaint} />
        </View>
      </Card>
      <SectionTitle>{t.goals.title}</SectionTitle>
      <Card onPress={() => router.push('/goals')}>
        <View style={styles.row}>
          <IconBadge icon="flag-outline" color={theme.income} size={44} />
          <View style={{ flex: 1, gap: 2 }}>
            <AppText variant="bodyStrong">{t.goals.entry}</AppText>
            <AppText variant="caption" muted>
              {activeGoals ? `${t.goals.count(activeGoals)} · ${t.goals.reserved.toLowerCase()}` : t.goals.new}
            </AppText>
          </View>
          {activeGoals ? <Amount value={reserved} currency="MGA" /> : null}
          <Ionicons name="chevron-forward" size={16} color={theme.textFaint} />
        </View>
      </Card>
      <SectionTitle>{t.projects.entry}</SectionTitle>
      <Card onPress={() => router.push('/projects')}>
        <View style={styles.row}>
          <IconBadge icon="hammer-outline" color={theme.transfer} size={44} />
          <View style={{ flex: 1, gap: 2 }}>
            <AppText variant="bodyStrong">{t.projects.entry}</AppText>
            <AppText variant="caption" muted>
              {ongoing.length ? `${t.projects.count(ongoing.length)} · ${t.projects.spent.toLowerCase()}` : t.projects.new}
            </AppText>
          </View>
          {ongoing.length ? <Amount value={ongoingSpent} /> : null}
          <Ionicons name="chevron-forward" size={16} color={theme.textFaint} />
        </View>
      </Card>
      {archived.length ? (
        <>
          <SectionTitle action={showArchived ? '−' : `+ ${archived.length}`} onAction={() => setShowArchived((s) => !s)}>
            {t.accounts.archived}
          </SectionTitle>
          {showArchived ? <Card style={{ paddingVertical: space.xs }}>{archived.map(row)}</Card> : null}
        </>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: space.md,
    paddingVertical: space.md,
  },
});
