export interface Theme {
  dark: boolean;
  bg: string;
  surface: string;
  surfaceAlt: string;
  border: string;
  text: string;
  textMuted: string;
  textFaint: string;
  accent: string;
  /** Text drawn on top of the accent colour. */
  onAccent: string;
  /** Accent used for text/links, readable on `bg`. */
  accentText: string;
  income: string;
  expense: string;
  transfer: string;
  warning: string;
  tabBar: string;
}

// Inspired by the reference: near-black background, cream text, yellow accent.
export const darkTheme: Theme = {
  dark: true,
  bg: '#141414',
  surface: '#1E1E1E',
  surfaceAlt: '#262626',
  border: '#2E2E2E',
  text: '#F4EFE6',
  textMuted: '#A19D94',
  textFaint: '#6B6862',
  accent: '#F8C540',
  onAccent: '#141414',
  accentText: '#F8C540',
  income: '#3DD68C',
  expense: '#FF5A4E',
  transfer: '#6C7BFF',
  warning: '#F5A524',
  tabBar: '#181818',
};

export const lightTheme: Theme = {
  dark: false,
  bg: '#F5F3EE',
  surface: '#FFFFFF',
  surfaceAlt: '#EFECE4',
  border: '#E4E0D6',
  text: '#161616',
  textMuted: '#6B6862',
  textFaint: '#A19D94',
  accent: '#F8C540',
  onAccent: '#141414',
  accentText: '#9A6B00',
  income: '#14995A',
  expense: '#D93A2F',
  transfer: '#4152E0',
  warning: '#B86E00',
  tabBar: '#FFFFFF',
};

export const ACCOUNT_COLORS = [
  '#F8C540',
  '#3DD68C',
  '#6C7BFF',
  '#FF5A4E',
  '#4E9F8E',
  '#D96BA8',
  '#E9824A',
  '#9B7BEA',
  '#3FB6D9',
  '#A19D94',
];

export const radius = { sm: 10, md: 16, lg: 24, pill: 999 };
export const space = { xs: 4, sm: 8, md: 12, lg: 16, xl: 24, xxl: 32 };

export function typeColor(theme: Theme, type: 'income' | 'expense' | 'transfer'): string {
  return theme[type];
}
