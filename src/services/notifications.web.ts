// Web (iPhone PWA): no local scheduled notifications, so no payment reminders.
import type { OccurrenceRecord, Recurring, ISODate } from '../domain/types';
import type { Dictionary } from '../i18n';
import type { MoneyFormat } from '../state/AppProvider';

export function configureNotifications(): void {}

export async function requestNotificationPermission(_t: Dictionary): Promise<boolean> {
  return false;
}

export async function rescheduleReminders(
  _enabled: boolean,
  _recurrings: Recurring[],
  _records: OccurrenceRecord[],
  _today: ISODate,
  _t: Dictionary,
  _money: MoneyFormat,
): Promise<void> {}
