import * as DocumentPicker from 'expo-document-picker';
import type { SQLiteDatabase } from 'expo-sqlite';
import { exportBackup, restoreBackup, type Snapshot } from '../db/repository';
import { todayISO } from '../domain/dates';
import { exportFileName, transactionsToCSV, validateBackup, type CSVLabels } from '../domain/exchange';
import type { NumberLocale } from '../domain/money';

// Web (iPhone PWA): no file system nor share sheet module; exports are file downloads
// (Safari shows them in Files > Downloads).
export class SharingUnavailableError extends Error {}

function download(name: string, content: string, mimeType: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: mimeType }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}

export async function shareBackup(db: SQLiteDatabase, fileName: string): Promise<void> {
  await saveBackup(db, fileName);
}

/** Same contract as on Android (file name, or null when cancelled): here a direct download, never cancelled. */
export async function saveBackup(db: SQLiteDatabase, fileName: string): Promise<string | null> {
  const name = exportFileName(fileName, todayISO(), 'json');
  const backup = await exportBackup(db);
  download(name, JSON.stringify(backup, null, 2), 'application/json');
  return name;
}

export async function shareCSV(snapshot: Snapshot, fileName: string, labels: CSVLabels, locale: NumberLocale): Promise<void> {
  const csv = '﻿' + transactionsToCSV(snapshot.transactions, snapshot.accounts, labels, locale, snapshot.projects);
  download(exportFileName(fileName, todayISO(), 'csv'), csv, 'text/csv');
}

export async function pickBackup() {
  const res = await DocumentPicker.getDocumentAsync({ type: ['application/json', 'text/plain', '*/*'] });
  if (res.canceled) return null;
  const asset = res.assets[0];
  const text = asset.file ? await asset.file.text() : await (await fetch(asset.uri)).text();
  return validateBackup(JSON.parse(text));
}

export { restoreBackup };
