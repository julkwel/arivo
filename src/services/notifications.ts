import * as Notifications from 'expo-notifications';
import { AndroidImportance } from 'expo-notifications';
import { Platform } from 'react-native';
import { addDays, daysBetween, parts } from '../domain/dates';
import { unpaidUntil } from '../domain/recurring';
import type { ISODate, OccurrenceRecord, Recurring } from '../domain/types';
import type { Dictionary } from '../i18n';
import type { MoneyFormat } from '../state/AppProvider';

const CHANNEL_ID = 'payments';
/** iOS keeps at most 64 pending local notifications. */
const MAX_SCHEDULED = 60;
const REMINDER_HOUR = 9;

const supported = Platform.OS === 'ios' || Platform.OS === 'android';

export function configureNotifications(): void {
  if (!supported) return;
  Notifications.setNotificationHandler({
    handleNotification: async () => ({
      shouldShowBanner: true,
      shouldShowList: true,
      shouldPlaySound: false,
      shouldSetBadge: false,
    }),
  });
}

/** Creates (or renames, after a language change) the Android channel shown in system settings. */
async function ensureChannel(t: Dictionary): Promise<void> {
  if (Platform.OS !== 'android') return;
  await Notifications.setNotificationChannelAsync(CHANNEL_ID, {
    name: t.notifications.channel,
    importance: AndroidImportance.HIGH,
  });
}

export async function requestNotificationPermission(t: Dictionary): Promise<boolean> {
  if (!supported) return false;
  await ensureChannel(t);
  const current = await Notifications.getPermissionsAsync();
  if (current.granted) return true;
  const asked = await Notifications.requestPermissionsAsync();
  return asked.granted;
}

function at(date: ISODate, hour: number): Date {
  const [y, m, d] = parts(date);
  return new Date(y, m - 1, d, hour, 0, 0);
}

/**
 * Replaces all scheduled reminders with one per unpaid occurrence (expense to pay, income
 * to receive) in the next 60 days, fired `remindDaysBefore` days ahead at 9:00 (or on the day itself).
 */
export async function rescheduleReminders(
  enabled: boolean,
  recurrings: Recurring[],
  records: OccurrenceRecord[],
  today: ISODate,
  t: Dictionary,
  money: MoneyFormat,
): Promise<void> {
  if (!supported) return;
  try {
    await Notifications.cancelAllScheduledNotificationsAsync();
    if (!enabled) return;
    const granted = (await Notifications.getPermissionsAsync()).granted;
    if (!granted) return;
    await ensureChannel(t);
    const now = Date.now();
    const occurrences = unpaidUntil(recurrings, records, today, addDays(today, 60)).filter((o) => o.status === 'upcoming');
    let count = 0;
    for (const o of occurrences) {
      if (count >= MAX_SCHEDULED) break;
      const remindOn = addDays(o.dueDate, -Math.max(0, o.recurring.remindDaysBefore));
      let fireAt = at(remindOn, REMINDER_HOUR);
      if (fireAt.getTime() <= now) fireAt = at(o.dueDate, REMINDER_HOUR);
      if (fireAt.getTime() <= now) continue;
      const days = daysBetween(remindOn < today ? o.dueDate : remindOn, o.dueDate);
      const income = o.recurring.kind === 'income';
      const amount = money.format(o.recurring.amount, o.recurring.currency);
      const when = days === 0 ? t.notifications.today : t.notifications.inDays(days);
      await Notifications.scheduleNotificationAsync({
        content: income
          ? { title: t.notifications.incomeTitle(o.recurring.name), body: t.notifications.incomeBody(amount, when) }
          : { title: t.notifications.dueTitle(o.recurring.name), body: t.notifications.dueBody(amount, when) },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date: fireAt,
          ...(Platform.OS === 'android' ? { channelId: CHANNEL_ID } : {}),
        },
      });
      count++;
    }
  } catch (e) {
    console.warn('[arivo] reminders not scheduled', e);
  }
}
