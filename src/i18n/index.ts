import { getLocales } from 'expo-localization';
import { en } from './en';
import { fr, type Dictionary } from './fr';

export type Language = 'fr' | 'en';
export type { Dictionary };

const DICTIONARIES: Record<Language, Dictionary> = { fr, en };

/**
 * First of the phone's preferred languages that the app speaks. Otherwise English,
 * except in Madagascar where French is the usual second language.
 */
export function systemLanguage(): Language {
  const locales = getLocales();
  for (const l of locales) {
    if (l.languageCode === 'fr' || l.languageCode === 'en') return l.languageCode;
  }
  return locales[0]?.regionCode === 'MG' ? 'fr' : 'en';
}

export function resolveLanguage(setting: string | undefined): Language {
  return setting === 'fr' || setting === 'en' ? setting : systemLanguage();
}

export function dictionary(lang: Language): Dictionary {
  return DICTIONARIES[lang];
}

const MONTHS: Record<Language, string[]> = {
  fr: ['janvier', 'février', 'mars', 'avril', 'mai', 'juin', 'juillet', 'août', 'septembre', 'octobre', 'novembre', 'décembre'],
  en: ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
};

const WEEKDAYS: Record<Language, string[]> = {
  fr: ['L', 'M', 'M', 'J', 'V', 'S', 'D'],
  en: ['M', 'T', 'W', 'T', 'F', 'S', 'S'],
};

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** "décembre 2026" / "December 2026" */
export function formatMonth(key: string, lang: Language): string {
  const [y, m] = key.split('-').map(Number);
  return capitalize(`${MONTHS[lang][m - 1]} ${y}`);
}

/** Short month label for charts: "déc." / "Dec". */
const SHORT_MONTHS: Record<Language, string[]> = {
  fr: ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
};

export function shortMonth(key: string, lang: Language): string {
  return SHORT_MONTHS[lang][Number(key.slice(5, 7)) - 1];
}

/** "11 déc. 2026" / "Dec 11, 2026" */
export function formatDate(date: string, lang: Language, withYear = true): string {
  const [y, , d] = date.split('-').map(Number);
  const month = shortMonth(date.slice(0, 7), lang);
  if (lang === 'en') return withYear ? `${month} ${d}, ${y}` : `${month} ${d}`;
  return withYear ? `${d} ${month} ${y}` : `${d} ${month}`;
}

export function weekdayInitials(lang: Language): string[] {
  return WEEKDAYS[lang];
}

export function monthNames(lang: Language): string[] {
  return MONTHS[lang].map(capitalize);
}

/** Local time of an ISO timestamp: "14:05" / "2:05 PM". */
export function formatTime(iso: string, lang: Language): string {
  const d = new Date(iso);
  const m = String(d.getMinutes()).padStart(2, '0');
  if (lang === 'fr') return `${String(d.getHours()).padStart(2, '0')}:${m}`;
  const h = d.getHours() % 12 || 12;
  return `${h}:${m} ${d.getHours() < 12 ? 'AM' : 'PM'}`;
}

/** "11 déc. 2026 à 14:05" / "Dec 11, 2026 at 2:05 PM" for an ISO timestamp, in local time. */
export function formatDateTime(iso: string, lang: Language): string {
  const d = new Date(iso);
  const date = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  return `${formatDate(date, lang)} ${lang === 'fr' ? 'à' : 'at'} ${formatTime(iso, lang)}`;
}
