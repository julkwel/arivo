import type { TransactionType } from './types';

export interface Category {
  key: string;
  /** Ionicons glyph name. */
  icon: string;
  color: string;
}

export const EXPENSE_CATEGORIES: Category[] = [
  { key: 'food', icon: 'restaurant-outline', color: '#F7C548' },
  { key: 'transport', icon: 'bus-outline', color: '#5B6CF0' },
  { key: 'housing', icon: 'home-outline', color: '#4E9F8E' },
  { key: 'bills', icon: 'flash-outline', color: '#E9824A' },
  { key: 'health', icon: 'medkit-outline', color: '#FF5A4E' },
  { key: 'education', icon: 'school-outline', color: '#9B7BEA' },
  { key: 'shopping', icon: 'bag-outline', color: '#D96BA8' },
  { key: 'leisure', icon: 'game-controller-outline', color: '#3FB6D9' },
  { key: 'family', icon: 'people-outline', color: '#B58A5A' },
  { key: 'phone', icon: 'phone-portrait-outline', color: '#7FA650' },
  { key: 'other', icon: 'ellipsis-horizontal', color: '#8A877F' },
];

export const INCOME_CATEGORIES: Category[] = [
  { key: 'salary', icon: 'briefcase-outline', color: '#3DD68C' },
  { key: 'business', icon: 'storefront-outline', color: '#4E9F8E' },
  { key: 'gift', icon: 'gift-outline', color: '#D96BA8' },
  { key: 'refund', icon: 'return-down-back-outline', color: '#5B6CF0' },
  { key: 'other', icon: 'ellipsis-horizontal', color: '#8A877F' },
];

/** Pseudo-category used for transfer fees in analytics. */
export const FEES_CATEGORY: Category = {
  key: 'fees',
  icon: 'swap-horizontal',
  color: '#6B7280',
};

export function categoriesFor(type: TransactionType): Category[] {
  return type === 'income' ? INCOME_CATEGORIES : type === 'expense' ? EXPENSE_CATEGORIES : [];
}

export function findCategory(key: string | null, type: TransactionType = 'expense'): Category {
  if (key === 'fees') return FEES_CATEGORY;
  const list = type === 'income' ? INCOME_CATEGORIES : EXPENSE_CATEGORIES;
  return list.find((c) => c.key === key) ?? list[list.length - 1];
}
