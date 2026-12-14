import { DatabaseSync } from 'node:sqlite';
import { describe, expect, it } from 'vitest';
import type { CreditDraft } from '../../domain/credit';
import { BACKUP_VERSION, validateBackup } from '../../domain/exchange';
import { creditRecurring } from '../../domain/credit';
import {
  createCreditRecurring,
  deleteCredit,
  deleteRecurring,
  exportBackup,
  insertCredit,
  loadSnapshot,
  restoreBackup,
  updateCredit,
} from '../repository';
import { MIGRATIONS, migrate } from '../schema';
import { adapter, memoryDb } from './sqlite';

const MCB: CreditDraft = {
  bank: ' MCB ',
  principal: 60_000_000,
  currency: 'MGA',
  disbursementDate: '2024-06-02',
  firstPaymentDate: '2025-06-02',
  lastPaymentDate: '2029-09-02',
  monthlyPayment: 1_350_000,
  annualRate: null,
  deferralCapitalized: true,
  bankRemaining: 36_000_000,
  bankRemainingDate: '2026-12-14',
  prepaymentPenalty: 5,
  recurringId: null,
  note: '',
};

describe('bank credits in the database', () => {
  it('stores, updates and deletes a credit without touching accounts', async () => {
    const { db } = await memoryDb();
    const id = await insertCredit(db, MCB);
    const s = await loadSnapshot(db);
    expect(s.credits).toEqual([expect.objectContaining({ id, bank: 'MCB', principal: 60_000_000, deferralCapitalized: true, bankRemaining: 36_000_000, prepaymentPenalty: 5 })]);
    expect(s.transactions).toEqual([]);

    // Without a bank figure, its date goes too.
    await updateCredit(db, id, { ...MCB, annualRate: 7.5, deferralCapitalized: false, bankRemaining: null, prepaymentPenalty: 3.5 });
    expect((await loadSnapshot(db)).credits[0]).toMatchObject({
      annualRate: 7.5,
      deferralCapitalized: false,
      bankRemaining: null,
      bankRemainingDate: null,
      prepaymentPenalty: 3.5,
    });
    await deleteCredit(db, id);
    expect((await loadSnapshot(db)).credits).toEqual([]);
  });

  it('links the recurring payment made from a credit, unlinks it when the recurring goes', async () => {
    const { db } = await memoryDb();
    const id = await insertCredit(db, MCB);
    const credit = (await loadSnapshot(db)).credits[0];
    const recurring = await createCreditRecurring(db, id, creditRecurring(credit, '2026-12-14', null, 'Crédit MCB')!);
    let s = await loadSnapshot(db);
    expect(s.credits[0].recurringId).toBe(recurring);
    expect(s.recurrings).toEqual([expect.objectContaining({ id: recurring, name: 'Crédit MCB', amount: 1_350_000, startDate: '2027-01-02' })]);
    // Editing the credit keeps the link; a backup keeps it too.
    await updateCredit(db, id, { ...MCB, note: 'Maison' });
    const backup = validateBackup(JSON.parse(JSON.stringify(await exportBackup(db))));
    const other = await memoryDb();
    await restoreBackup(other.db, backup);
    expect((await loadSnapshot(other.db)).credits[0].recurringId).toBe(recurring);
    await deleteRecurring(db, recurring);
    s = await loadSnapshot(db);
    expect(s.credits[0]).toMatchObject({ recurringId: null, note: 'Maison' });
  });

  it('round-trips credits through a backup and restores older files without credits', async () => {
    const { db } = await memoryDb();
    await insertCredit(db, MCB);
    const backup = validateBackup(JSON.parse(JSON.stringify(await exportBackup(db))));
    expect(backup.version).toBe(BACKUP_VERSION);
    const other = await memoryDb();
    await restoreBackup(other.db, backup);
    expect((await loadSnapshot(other.db)).credits).toEqual((await loadSnapshot(db)).credits);
    expect(() => validateBackup({ ...backup, credits: [{ ...backup.credits[0], lastPaymentDate: '2025-01-01' }] })).toThrow(/invalid credit/);
    expect(() => validateBackup({ ...backup, credits: [{ ...backup.credits[0], recurringId: 42 }] })).toThrow(/unknown recurring/);
    expect(() => validateBackup({ ...backup, credits: [{ ...backup.credits[0], prepaymentPenalty: 120 }] })).toThrow(/invalid credit/);

    // A v9 file has credits without a penalty: unknown.
    const { prepaymentPenalty: _p, ...v9credit } = backup.credits[0];
    const v9 = validateBackup(JSON.parse(JSON.stringify({ ...backup, version: 9, credits: [v9credit] })));
    expect(v9.credits[0].prepaymentPenalty).toBeNull();
    await restoreBackup(other.db, v9);
    expect((await loadSnapshot(other.db)).credits[0]).toMatchObject({ bank: 'MCB', prepaymentPenalty: null });

    // A v8 file has no credits: restoring it leaves none.
    const { credits: _c, ...v8 } = { ...backup, version: 8 };
    await restoreBackup(other.db, validateBackup(JSON.parse(JSON.stringify(v8))));
    expect((await loadSnapshot(other.db)).credits).toEqual([]);
  });
});

describe('migration v10', () => {
  it('adds credits without touching existing data', async () => {
    const raw = new DatabaseSync(':memory:');
    for (let v = 0; v < 9; v++) raw.exec(MIGRATIONS[v]);
    raw.exec(`
      PRAGMA user_version = 9;
      INSERT INTO accounts (id, name, type, color, initial_balance, created_at) VALUES (1, 'MVola', 'mobile', '#000', 0, '2026-12-01T00:00:00Z');
      INSERT INTO goals (name, target_amount, start_date, target_date, created_at) VALUES ('Moto', 1950000, '2026-12-15', '2027-06-30', '');
    `);
    await migrate(adapter(raw));
    expect(raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length });
    expect(raw.prepare('SELECT name FROM goals').all()).toEqual([{ name: 'Moto' }]);
    const insert = (first: string, last: string, payment = 1) =>
      raw.exec(`INSERT INTO credits (bank, principal, disbursement_date, first_payment_date, last_payment_date, monthly_payment, created_at)
        VALUES ('MCB', 100, '2024-06-02', '${first}', '${last}', ${payment}, '')`);
    insert('2025-06-02', '2029-09-02');
    expect(raw.prepare('SELECT currency, deferral_capitalized, annual_rate, note FROM credits').get()).toEqual({
      currency: 'MGA',
      deferral_capitalized: 1,
      annual_rate: null,
      note: '',
    });
    expect(() => insert('2024-06-01', '2029-09-02')).toThrow(/CHECK/);
    expect(() => insert('2025-06-02', '2025-05-02')).toThrow(/CHECK/);
    expect(() => insert('2025-06-02', '2029-09-02', 0)).toThrow(/CHECK/);
  });
});

describe('migration v11', () => {
  it('adds the early repayment penalty, unknown for the credits already there', async () => {
    const raw = new DatabaseSync(':memory:');
    for (let v = 0; v < 10; v++) raw.exec(MIGRATIONS[v]);
    raw.exec(`
      PRAGMA user_version = 10;
      INSERT INTO credits (bank, principal, disbursement_date, first_payment_date, last_payment_date, monthly_payment, created_at)
        VALUES ('MCB', 60000000, '2024-06-02', '2025-06-02', '2029-09-02', 1350000, '');
    `);
    await migrate(adapter(raw));
    expect(raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: MIGRATIONS.length });
    expect(raw.prepare('SELECT bank, prepayment_penalty FROM credits').get()).toEqual({ bank: 'MCB', prepayment_penalty: null });
    expect(() => raw.exec('UPDATE credits SET prepayment_penalty = 101')).toThrow(/CHECK/);
    expect(() => raw.exec('UPDATE credits SET prepayment_penalty = -1')).toThrow(/CHECK/);
    raw.exec('UPDATE credits SET prepayment_penalty = 5');
  });
});
