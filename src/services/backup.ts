import * as DocumentPicker from 'expo-document-picker';
import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';
import type { SQLiteDatabase } from 'expo-sqlite';
import { exportBackup, restoreBackup, type Snapshot } from '../db/repository';
import { todayISO } from '../domain/dates';
import { transactionsToCSV, validateBackup, type CSVLabels } from '../domain/exchange';
import type { NumberLocale } from '../domain/money';

export class SharingUnavailableError extends Error {}

async function shareText(name: string, content: string, mimeType: string, UTI: string): Promise<void> {
  if (!(await Sharing.isAvailableAsync())) throw new SharingUnavailableError('sharing unavailable');
  const file = new File(Paths.cache, name);
  if (file.exists) file.delete();
  file.create();
  file.write(content);
  await Sharing.shareAsync(file.uri, { mimeType, UTI, dialogTitle: name });
}

export async function shareBackup(db: SQLiteDatabase, fileName: string): Promise<void> {
  const backup = await exportBackup(db);
  await shareText(`${fileName}-${todayISO()}.json`, JSON.stringify(backup, null, 2), 'application/json', 'public.json');
}

/** CSV with translated column titles, types and categories; `fileName` is translated too. */
export async function shareCSV(snapshot: Snapshot, fileName: string, labels: CSVLabels, locale: NumberLocale): Promise<void> {
  // The BOM makes Excel read the file as UTF-8 (accents in labels and notes).
  const csv = '\uFEFF' + transactionsToCSV(snapshot.transactions, snapshot.accounts, labels, locale);
  await shareText(`${fileName}-${todayISO()}.csv`, csv, 'text/csv', 'public.comma-separated-values-text');
}

/** Lets the user pick a backup file and validates it. Returns null when cancelled. */
export async function pickBackup() {
  const res = await DocumentPicker.getDocumentAsync({
    type: ['application/json', 'text/plain', '*/*'],
    copyToCacheDirectory: true,
  });
  if (res.canceled) return null;
  const text = await new File(res.assets[0].uri).text();
  return validateBackup(JSON.parse(text));
}

export { restoreBackup };
