import { DEFAULT_CURRENCY, isCurrency, type Currency } from '../domain/money';

export type ThemeSetting = 'system' | 'dark' | 'light';
export type LanguageSetting = 'system' | 'fr' | 'en';
/** Rates used for conversions: market (open.er-api.com) or MCB counter rates. */
export type RatesSourceSetting = 'market' | 'mcb';

export interface Settings {
  theme: ThemeSetting;
  language: LanguageSetting;
  /** Currency of every total; each account keeps its own currency. */
  currency: Currency;
  /** With 'mcb', currencies MCB does not quote still use the market rates. */
  ratesSource: RatesSourceSetting;
  /** The first-launch screen (language, currency) was completed. */
  onboarded: boolean;
  excludeSavings: boolean;
  notifications: boolean;
  lowBudgetThreshold: number;
  /** Money set aside for savings goals is taken out of the daily budget. */
  reserveGoals: boolean;
  /** v1 PIN (SHA-256 of salt + PIN), moved to SecureStore at the first unlock; empty otherwise. */
  pinHash: string;
  pinSalt: string;
  biometrics: boolean;
}

export type SettingKey = keyof Settings;

export const DEFAULT_SETTINGS: Settings = {
  theme: 'dark',
  language: 'system',
  currency: DEFAULT_CURRENCY,
  ratesSource: 'market',
  onboarded: false,
  excludeSavings: false,
  notifications: false,
  lowBudgetThreshold: 10000,
  reserveGoals: true,
  pinHash: '',
  pinSalt: '',
  biometrics: false,
};

/** Settings are stored as text in the `settings` table. */
export function parseSettings(raw: Record<string, string>): Settings {
  const bool = (k: SettingKey) => (raw[k] == null ? (DEFAULT_SETTINGS[k] as boolean) : raw[k] === '1');
  const oneOf = <T extends string>(k: SettingKey, values: T[]): T =>
    values.includes(raw[k] as T) ? (raw[k] as T) : (DEFAULT_SETTINGS[k] as T);
  const threshold = Number(raw.lowBudgetThreshold);
  return {
    theme: oneOf('theme', ['system', 'dark', 'light']),
    language: oneOf('language', ['system', 'fr', 'en']),
    currency: isCurrency(raw.currency) ? raw.currency : DEFAULT_CURRENCY,
    ratesSource: oneOf('ratesSource', ['market', 'mcb']),
    onboarded: bool('onboarded'),
    excludeSavings: bool('excludeSavings'),
    notifications: bool('notifications'),
    lowBudgetThreshold: Number.isSafeInteger(threshold) && threshold >= 0 ? threshold : DEFAULT_SETTINGS.lowBudgetThreshold,
    reserveGoals: bool('reserveGoals'),
    pinHash: raw.pinHash ?? '',
    pinSalt: raw.pinSalt ?? '',
    biometrics: bool('biometrics'),
  };
}

export function serializeSetting(value: Settings[SettingKey]): string {
  return typeof value === 'boolean' ? (value ? '1' : '0') : String(value);
}
