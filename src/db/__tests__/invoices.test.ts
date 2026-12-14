import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import { validateBackup } from '../../domain/exchange';
import { scanExpenses } from '../../domain/invoice';
import { deleteTransaction, exportBackup, getInvoiceImage, insertAccount, insertScannedExpenses, loadSnapshot, restoreBackup } from '../repository';
import { MIGRATIONS, migrate } from '../schema';
import { adapter, memoryDb } from './sqlite';

const PHOTO = 'data:image/jpeg;base64,/9j/4AAQ';

async function setup() {
  const { raw, db } = await memoryDb();
  const account = await insertAccount(db, { name: 'Principal', type: 'bank', color: '#000', currency: 'MGA', initialBalance: 0 });
  const drafts = scanExpenses({
    mode: 'lines',
    lines: [
      { label: 'Ciment', quantity: 10, unitPrice: 32000, amount: 320000, category: 'housing' },
      { label: 'Pointes', quantity: 1, unitPrice: 5000, amount: 5000, category: 'shopping' },
    ],
    total: 325000,
    accountId: account,
    date: '2026-12-08',
    category: 'shopping',
    vendor: 'Quincaillerie Soa',
    quantity: String,
  });
  return { raw, db, account, drafts };
}

describe('scanned invoices in the database', () => {
  it('saves all the expenses of an invoice, without photo by default', async () => {
    const { raw, db, drafts } = await setup();
    await insertScannedExpenses(db, drafts, null);
    const s = await loadSnapshot(db);
    expect(s.transactions.map((t) => [t.amount, t.category, t.note, t.invoiceId])).toEqual([
      [5000, 'shopping', 'Pointes · Quincaillerie Soa', null],
      [320000, 'housing', 'Ciment ×10 · Quincaillerie Soa', null],
    ]);
    expect(raw.prepare('SELECT COUNT(*) AS n FROM invoices').get()).toEqual({ n: 0 });
  });

  it('keeps the photo with its expenses until the last one is deleted', async () => {
    const { db, drafts } = await setup();
    await insertScannedExpenses(db, drafts, PHOTO);
    const [a, b] = (await loadSnapshot(db)).transactions;
    expect(a.invoiceId).not.toBeNull();
    expect(b.invoiceId).toBe(a.invoiceId);
    expect(await getInvoiceImage(db, a.invoiceId!)).toBe(PHOTO);
    await deleteTransaction(db, a.id);
    expect(await getInvoiceImage(db, a.invoiceId!)).toBe(PHOTO);
    await deleteTransaction(db, b.id);
    expect(await getInvoiceImage(db, a.invoiceId!)).toBeNull();
  });

  it('saves nothing when one expense fails', async () => {
    const { db, drafts } = await setup();
    await expect(insertScannedExpenses(db, [drafts[0], { ...drafts[1], accountId: 999 }], PHOTO)).rejects.toThrow();
    expect((await loadSnapshot(db)).transactions).toEqual([]);
  });

  it('carries the photos in backups', async () => {
    const { db, drafts } = await setup();
    await insertScannedExpenses(db, drafts, PHOTO);
    const backup = validateBackup(JSON.parse(JSON.stringify(await exportBackup(db))));
    expect(backup.invoices).toHaveLength(1);
    const other = await memoryDb();
    await restoreBackup(other.db, backup);
    const [tx] = (await loadSnapshot(other.db)).transactions;
    expect(await getInvoiceImage(other.db, tx.invoiceId!)).toBe(PHOTO);
    expect(() => validateBackup({ ...backup, invoices: [] })).toThrow(/unknown invoice/);
  });
});

describe('migration v7', () => {
  it('adds invoices without touching existing transactions', async () => {
    const raw = new DatabaseSync(':memory:');
    for (let v = 0; v < 6; v++) raw.exec(MIGRATIONS[v]);
    raw.exec(`
      PRAGMA user_version = 6;
      INSERT INTO accounts (id, name, type, color, initial_balance, created_at) VALUES (1, 'MVola', 'mobile', '#000', 0, '2026-12-01T00:00:00Z');
      INSERT INTO transactions (id, type, amount, account_id, category, date, created_at) VALUES (1, 'expense', 5000, 1, 'food', '2026-12-01', '2026-12-01T00:00:00Z');
    `);
    await migrate(adapter(raw));
    expect(raw.prepare('SELECT id, amount, invoice_id FROM transactions').all()).toEqual([{ id: 1, amount: 5000, invoice_id: null }]);
    expect(raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length });
  });
});
