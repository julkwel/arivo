import NetInfo from '@react-native-community/netinfo';
import { useSQLiteContext, type SQLiteDatabase } from 'expo-sqlite';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState, useColorScheme } from 'react-native';
import {
  loadBankRates,
  loadRateHistory,
  loadRates,
  loadSnapshot,
  makeDueTransfers,
  saveBankRates,
  saveRateDay,
  saveRates,
  setSetting as saveSetting,
  type Snapshot,
} from '../db/repository';
import { serialized } from '../db/serial';
import { bankRateTable, mergeRates, type BankRates } from '../domain/bank';
import { accountBalances, inMainCurrency } from '../domain/balances';
import { todayISO } from '../domain/dates';
import type { RateHistory } from '../domain/foreign';
import { BUNDLED_RATES, isStale, makeFx, type Fx, type RateTable } from '../domain/fx';
import { dueTransfers } from '../domain/recurring';
import { formatCompact, formatMoney, formatNumber, type Currency, type FormatOptions } from '../domain/money';
import type { ISODate } from '../domain/types';
import { dictionary, resolveLanguage, type Dictionary, type Language } from '../i18n';
import { rescheduleReminders } from '../services/notifications';
import { downloadMcbRates, downloadRates, downloadRatesOn } from '../services/rates';
import { darkTheme, lightTheme, type Theme } from '../ui/theme';
import { parseSettings, serializeSetting, type SettingKey, type Settings } from './settings';
import { useFamilySync, type FamilySync } from './useFamilySync';

/** Formatting bound to the current language and main currency. */
export interface MoneyFormat {
  /** Amount in minor units of `currency` (main currency by default). */
  format: (minor: number, currency?: Currency, opts?: FormatOptions) => string;
  compact: (minor: number, currency?: Currency) => string;
  number: (value: number, decimals?: number) => string;
}

export type RatesStatus = 'idle' | 'loading' | 'error';

interface AppContextValue extends Snapshot {
  db: SQLiteDatabase;
  prefs: Settings;
  /** Current balance of every account, in the account's currency. */
  balances: Map<number, number>;
  /** Transactions converted to the main currency, for totals mixing accounts. */
  mainTransactions: Snapshot['transactions'];
  /** Some account is not in the main currency, so totals depend on exchange rates. */
  multiCurrency: boolean;
  today: ISODate;
  theme: Theme;
  t: Dictionary;
  lang: Language;
  money: MoneyFormat;
  /** Conversion to the main currency with the cached exchange rates. */
  fx: Fx;
  /** Cached market rates as stored (bundled ones until the first download). */
  rates: RateTable;
  ratesStatus: RatesStatus;
  /** Cached MCB counter rates, null until the first download. */
  mcb: BankRates | null;
  mcbStatus: RatesStatus;
  /** Every market and MCB rate seen, per publication day, for operations in a foreign currency. */
  rateHistory: RateHistory;
  /** Downloads the market rates of a past day once, when online (no-op otherwise). */
  ensureRatesOn: (date: ISODate) => Promise<void>;
  /** null until NetInfo answers. */
  online: boolean | null;
  refreshRates: () => Promise<void>;
  /** Runs a write against the database, then reloads everything. */
  mutate: (write: (db: SQLiteDatabase) => Promise<unknown>) => Promise<void>;
  setSetting: <K extends SettingKey>(key: K, value: Settings[K]) => Promise<void>;
  /** Changes the main currency; amounts set in it (low budget threshold) are converted. */
  setMainCurrency: (currency: Currency) => Promise<void>;
  reload: () => Promise<void>;
  /** Family sync between phones (docs/sync-famille.md). */
  sync: FamilySync;
}

const AppContext = createContext<AppContextValue | null>(null);

const EMPTY: Snapshot = {
  accounts: [],
  transactions: [],
  recurrings: [],
  records: [],
  loans: [],
  loanRepayments: [],
  goals: [],
  goalContributions: [],
  credits: [],
  projects: [],
  settings: {},
};

/** The bundled rates are the history until something is downloaded. */
const BUNDLED_DAY: RateHistory['market'][number] = {
  date: BUNDLED_RATES.date,
  fetchedOn: BUNDLED_RATES.date,
  base: BUNDLED_RATES.base,
  rates: BUNDLED_RATES.rates,
};

/** Rates are downloaded again when older than this, as soon as the phone is online. */
const RATES_MAX_AGE_HOURS = 12;
/** Minimum delay between two automatic attempts after a failure. */
const RETRY_MS = 5 * 60_000;

export function AppProvider({ children }: { children: ReactNode }) {
  const db = useSQLiteContext();
  const scheme = useColorScheme();
  const [snapshot, setSnapshot] = useState<Snapshot | null>(null);
  const [rates, setRates] = useState<RateTable | null>(null);
  const [ratesStatus, setRatesStatus] = useState<RatesStatus>('idle');
  const [mcb, setMcb] = useState<BankRates | null>(null);
  const [mcbStatus, setMcbStatus] = useState<RatesStatus>('idle');
  const [storedHistory, setStoredHistory] = useState<RateHistory>({ market: [], mcb: [] });
  const [online, setOnline] = useState<boolean | null>(null);
  const [today, setToday] = useState(todayISO);

  const reload = useCallback(async () => {
    setSnapshot(await loadSnapshot(db));
  }, [db]);

  useEffect(() => {
    let live = true;
    Promise.all([loadSnapshot(db), loadRates(db), loadBankRates(db, 'mcb'), loadRateHistory(db)]).then(([s, r, m, h]) => {
      if (!live) return;
      setSnapshot(s);
      setRates(r);
      setMcb(m);
      setStoredHistory(h);
    });
    return () => {
      live = false;
    };
  }, [db]);

  // The date changes while the app sits in the background.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') setToday(todayISO());
    });
    return () => sub.remove();
  }, []);

  useEffect(() => NetInfo.addEventListener((s) => setOnline(!!s.isConnected && s.isInternetReachable !== false)), []);

  const loading = useRef(false);
  const refreshRates = useCallback(async () => {
    if (loading.current) return;
    loading.current = true;
    setRatesStatus('loading');
    setMcbStatus('loading');
    // Downloads run in parallel and each source fails on its own. Saves run one
    // after the other: expo-sqlite cannot nest transactions on one connection.
    const [market, bank] = await Promise.allSettled([downloadRates(), downloadMcbRates()]);
    try {
      if (market.status === 'rejected') throw market.reason;
      await serialized(db, () => saveRates(db, market.value));
      setRates(market.value);
      setRatesStatus('idle');
    } catch (e) {
      console.warn('[arivo] exchange rates not updated', e);
      setRatesStatus('error');
    }
    try {
      if (bank.status === 'rejected') throw bank.reason;
      await serialized(db, () => saveBankRates(db, bank.value));
      setMcb(bank.value);
      setMcbStatus('idle');
    } catch (e) {
      console.warn('[arivo] MCB rates not updated', e);
      setMcbStatus('error');
    }
    setStoredHistory(await loadRateHistory(db));
    loading.current = false;
  }, [db]);

  // One attempt per day and session: a day without a file (future, too old) is not retried.
  const triedDays = useRef(new Set<string>());
  const ensureRatesOn = useCallback(
    async (date: ISODate) => {
      if (!online || date > todayISO() || triedDays.current.has(date)) return;
      triedDays.current.add(date);
      try {
        const day = await downloadRatesOn(date);
        await serialized(db, () => saveRateDay(db, day));
        setStoredHistory(await loadRateHistory(db));
      } catch (e) {
        console.warn(`[arivo] rates of ${date} not downloaded`, e);
      }
    },
    [db, online],
  );
  const rateHistory = useMemo(
    () => (storedHistory.market.length ? storedHistory : { ...storedHistory, market: [BUNDLED_DAY] }),
    [storedHistory],
  );

  // Offline-first: the cache is always used; it is refreshed in the background
  // when the phone is online and the rates are old.
  const lastAttempt = useRef(0);
  useEffect(() => {
    if (!online || !rates) return;
    const now = new Date();
    const mcbStale = !mcb || isStale(bankRateTable(mcb), now, RATES_MAX_AGE_HOURS);
    if (!isStale(rates, now, RATES_MAX_AGE_HOURS) && !mcbStale) return;
    if (Date.now() - lastAttempt.current < RETRY_MS) return;
    lastAttempt.current = Date.now();
    void Promise.resolve().then(refreshRates);
  }, [online, rates, mcb, today, refreshRates]);

  const sync = useFamilySync(db, online, reload, false);
  const { schedule } = sync;

  // Writes go one after the other, never inside a sync's transaction; the family gets them a few seconds later.
  const mutate = useCallback(
    async (write: (db: SQLiteDatabase) => Promise<unknown>) => {
      await serialized(db, () => write(db));
      await reload();
      schedule();
    },
    [db, reload, schedule],
  );

  const setSetting = useCallback(
    async <K extends SettingKey>(key: K, value: Settings[K]) => {
      await serialized(db, () => saveSetting(db, key, serializeSetting(value)));
      await reload();
      schedule();
    },
    [db, reload, schedule],
  );

  const data = snapshot ?? EMPTY;
  const prefs = useMemo(() => parseSettings(data.settings), [data.settings]);
  const currentCurrency = prefs.currency;
  const currentThreshold = prefs.lowBudgetThreshold;
  // MCB rates when chosen and available; currencies MCB does not quote come from the market.
  const conversionTable = useMemo(
    () => (rates && prefs.ratesSource === 'mcb' && mcb ? mergeRates(bankRateTable(mcb), rates) : (rates ?? undefined)),
    [rates, mcb, prefs.ratesSource],
  );
  const setMainCurrency = useCallback(
    async (currency: Currency) => {
      if (currency === currentCurrency) return;
      const threshold = makeFx(currency, conversionTable).convert(currentThreshold, currentCurrency);
      await serialized(db, () =>
        db.withTransactionAsync(async () => {
          await saveSetting(db, 'currency', currency);
          await saveSetting(db, 'lowBudgetThreshold', String(threshold));
        }),
      );
      await reload();
      schedule();
    },
    [db, reload, schedule, conversionTable, currentCurrency, currentThreshold],
  );
  const lang = resolveLanguage(prefs.language);
  const t = dictionary(lang);
  const dark = prefs.theme === 'system' ? scheme !== 'light' : prefs.theme === 'dark';
  const theme = dark ? darkTheme : lightTheme;
  const balances = useMemo(() => accountBalances(data.accounts, data.transactions), [data.accounts, data.transactions]);
  const fx = useMemo(() => makeFx(prefs.currency, conversionTable), [prefs.currency, conversionTable]);
  const mainTransactions = useMemo(() => inMainCurrency(data.transactions, data.accounts, fx), [data.transactions, data.accounts, fx]);
  const multiCurrency = data.accounts.some((a) => !a.archived && a.currency !== prefs.currency);
  const money = useMemo<MoneyFormat>(
    () => ({
      format: (minor, currency = prefs.currency, opts) => formatMoney(minor, currency, lang, opts),
      compact: (minor, currency = prefs.currency) => formatCompact(minor, currency, lang),
      number: (value, decimals = 0) => formatNumber(value, lang, decimals),
    }),
    [prefs.currency, lang],
  );

  // Recurring transfers due today or earlier are made automatically, at launch and
  // when the day changes. Each one is atomic and recorded, so it is never made twice.
  const making = useRef(false);
  useEffect(() => {
    if (!snapshot || !rates || making.current) return;
    const due = dueTransfers(snapshot.recurrings, snapshot.records, snapshot.accounts, today, fx);
    if (!due.length) return;
    making.current = true;
    serialized(db, () => makeDueTransfers(db, due))
      .then(reload)
      .then(schedule)
      .catch((e) => console.warn('[arivo] recurring transfers not made', e))
      .finally(() => {
        making.current = false;
      });
  }, [snapshot, rates, today, fx, db, reload, schedule]);

  // Keep reminders in sync with recurrings, payments, language and the setting (debounced).
  // Transfers are made by themselves: no reminder. Incomes get one, to mark them received.
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    if (!snapshot) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      const reminded = snapshot.recurrings.filter((r) => r.kind !== 'transfer');
      rescheduleReminders(prefs.notifications, reminded, snapshot.records, today, t, money);
    }, 800);
    return () => {
      if (timer.current) clearTimeout(timer.current);
    };
  }, [snapshot, prefs.notifications, today, t, money]);

  const value = useMemo<AppContextValue | null>(
    () =>
      rates && {
        ...data,
        db,
        prefs,
        balances,
        mainTransactions,
        multiCurrency,
        today,
        theme,
        t,
        lang,
        money,
        fx,
        rates,
        ratesStatus,
        mcb,
        mcbStatus,
        rateHistory,
        ensureRatesOn,
        online,
        refreshRates,
        mutate,
        setSetting,
        setMainCurrency,
        reload,
        sync,
      },
    [
      data,
      db,
      prefs,
      balances,
      mainTransactions,
      multiCurrency,
      today,
      theme,
      t,
      lang,
      money,
      fx,
      rates,
      ratesStatus,
      mcb,
      mcbStatus,
      rateHistory,
      ensureRatesOn,
      online,
      refreshRates,
      mutate,
      setSetting,
      setMainCurrency,
      reload,
      sync,
    ],
  );

  if (!snapshot || !value) return null;
  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp(): AppContextValue {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error('useApp must be used inside AppProvider');
  return ctx;
}
