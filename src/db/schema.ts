import type { SQLiteDatabase } from 'expo-sqlite';

export const DATABASE_NAME = 'arivo.db';

/** Tables whose rows travel between the phones of a family, uid-keyed. */
const SYNCED_TABLES_V12 = [
  'accounts',
  'transactions',
  'recurrings',
  'occurrence_records',
  'loans',
  'loan_repayments',
  'goals',
  'goal_contributions',
  'credits',
  'invoices',
];

/** Settings shared by the family; the others (PIN, theme, language…) stay on the phone. */
const SHARED_SETTINGS_V12 = ['currency', 'ratesSource', 'excludeSavings', 'reserveGoals', 'lowBudgetThreshold'];

/** A random UUID v4 (SQLite has no uuid function). */
const UUID_SQL = `lower(hex(randomblob(4)) || '-' || hex(randomblob(2)) || '-4' || substr(hex(randomblob(2)), 2) || '-'
  || substr('89ab', 1 + (abs(random()) % 4), 1) || substr(hex(randomblob(2)), 2) || '-' || hex(randomblob(6)))`;

/**
 * Next clock of this phone, "<ms 13 digits>-<counter 4 digits>-<node>" (src/domain/sync/hlc.ts):
 * the wall clock if it is ahead of the last clock seen, else the last one plus one.
 */
const NEXT_HLC_SQL = `(SELECT CASE
    WHEN now_ms > last_ms THEN printf('%013d-0000-%s', now_ms, node)
    WHEN last_c >= 9999 THEN printf('%013d-0000-%s', last_ms + 1, node)
    ELSE printf('%013d-%04d-%s', last_ms, last_c + 1, node) END
  FROM (SELECT CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER) AS now_ms,
    CAST(substr(hlc, 1, 13) AS INTEGER) AS last_ms, CAST(substr(hlc, 15, 4) AS INTEGER) AS last_c, node
    FROM sync_state WHERE id = 1))`;

const TRACKING_SQL = '(SELECT enabled = 1 AND applying = 0 FROM sync_state WHERE id = 1)';

/** Ticks the clock and notes the change of (tbl, uid). Frozen with v12. */
function noteChange(tbl: string, uid: string, deleted: 0 | 1) {
  return `
    UPDATE sync_state SET hlc = ${NEXT_HLC_SQL} WHERE id = 1;
    INSERT INTO sync_rows (tbl, uid, hlc, dirty, deleted) VALUES ('${tbl}', ${uid}, (SELECT hlc FROM sync_state WHERE id = 1), 1, ${deleted})
      ON CONFLICT (tbl, uid) DO UPDATE SET hlc = excluded.hlc, dirty = 1, deleted = excluded.deleted;`;
}

/** uid, its unique index and the triggers noting changes, for one synced table. Frozen with v12. */
function syncTriggers(t: string): string {
  return `
  ALTER TABLE ${t} ADD COLUMN uid TEXT;
  UPDATE ${t} SET uid = ${UUID_SQL};
  CREATE UNIQUE INDEX ${t}_uid ON ${t}(uid);
  -- Rows inserted by the app get their uid here; the UPDATE notes the insert below.
  CREATE TRIGGER ${t}_uid AFTER INSERT ON ${t} WHEN NEW.uid IS NULL BEGIN
    UPDATE ${t} SET uid = ${UUID_SQL} WHERE rowid = NEW.rowid;
  END;
  CREATE TRIGGER ${t}_sync_insert AFTER INSERT ON ${t} WHEN NEW.uid IS NOT NULL AND ${TRACKING_SQL} BEGIN${noteChange(t, 'NEW.uid', 0)}
  END;
  CREATE TRIGGER ${t}_sync_update AFTER UPDATE ON ${t} WHEN NEW.uid IS NOT NULL AND ${TRACKING_SQL} BEGIN${noteChange(t, 'NEW.uid', 0)}
  END;
  CREATE TRIGGER ${t}_sync_delete AFTER DELETE ON ${t} WHEN OLD.uid IS NOT NULL AND ${TRACKING_SQL} BEGIN${noteChange(t, 'OLD.uid', 1)}
  END;`;
}

function v12(): string {
  const tables = SYNCED_TABLES_V12.map(syncTriggers);
  const shared = SHARED_SETTINGS_V12.map((k) => `'${k}'`).join(', ');
  return `
  -- enabled: this phone is in a family. applying: a remote change is being written (not noted).
  -- node: random suffix of this phone's clock, so two phones never share a clock value.
  CREATE TABLE sync_state (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    enabled INTEGER NOT NULL DEFAULT 0,
    applying INTEGER NOT NULL DEFAULT 0,
    family_id TEXT,
    device_id TEXT,
    server_url TEXT,
    server_epoch TEXT,
    cursor INTEGER NOT NULL DEFAULT 0,
    node TEXT NOT NULL,
    hlc TEXT NOT NULL DEFAULT '0000000000000-0000-'
  );
  INSERT INTO sync_state (id, node) VALUES (1, lower(hex(randomblob(4))));

  -- Last known version of every synced row; deleted = tombstone, dirty = still to push.
  CREATE TABLE sync_rows (
    tbl TEXT NOT NULL,
    uid TEXT NOT NULL,
    hlc TEXT NOT NULL,
    dirty INTEGER NOT NULL DEFAULT 1,
    deleted INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (tbl, uid)
  ) WITHOUT ROWID;
  CREATE INDEX sync_rows_dirty ON sync_rows(dirty) WHERE dirty = 1;
  ${tables.join('\n')}

  -- Settings are keyed by name: the key is their uid.
  CREATE TRIGGER settings_sync_insert AFTER INSERT ON settings WHEN NEW.key IN (${shared}) AND ${TRACKING_SQL} BEGIN${noteChange('settings', 'NEW.key', 0)}
  END;
  CREATE TRIGGER settings_sync_update AFTER UPDATE ON settings WHEN NEW.key IN (${shared}) AND ${TRACKING_SQL} BEGIN${noteChange('settings', 'NEW.key', 0)}
  END;
  CREATE TRIGGER settings_sync_delete AFTER DELETE ON settings WHEN OLD.key IN (${shared}) AND ${TRACKING_SQL} BEGIN${noteChange('settings', 'OLD.key', 1)}
  END;
  `;
}

/**
 * Each entry migrates the schema from version i to i+1 (stored in PRAGMA user_version).
 * Never edit a shipped entry: add a new one.
 */
export const MIGRATIONS: string[] = [
  `
  CREATE TABLE accounts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    type TEXT NOT NULL CHECK (type IN ('cash','bank','mobile','savings')),
    color TEXT NOT NULL,
    initial_balance INTEGER NOT NULL DEFAULT 0,
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE recurrings (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK (amount > 0),
    currency TEXT NOT NULL CHECK (currency IN ('MGA','EUR','USD')),
    rate REAL NOT NULL CHECK (rate > 0),
    frequency TEXT NOT NULL CHECK (frequency IN ('weekly','monthly','quarterly','yearly')),
    start_date TEXT NOT NULL,
    end_date TEXT,
    account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    category TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    remind_days_before INTEGER NOT NULL DEFAULT 2,
    created_at TEXT NOT NULL
  );

  CREATE TABLE transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    type TEXT NOT NULL CHECK (type IN ('income','expense','transfer')),
    amount INTEGER NOT NULL CHECK (amount > 0),
    fee INTEGER NOT NULL DEFAULT 0 CHECK (fee >= 0),
    account_id INTEGER NOT NULL REFERENCES accounts(id) ON DELETE RESTRICT,
    to_account_id INTEGER REFERENCES accounts(id) ON DELETE RESTRICT,
    category TEXT,
    note TEXT NOT NULL DEFAULT '',
    date TEXT NOT NULL,
    created_at TEXT NOT NULL,
    recurring_id INTEGER REFERENCES recurrings(id) ON DELETE SET NULL,
    CHECK (type = 'transfer' OR (to_account_id IS NULL AND fee = 0)),
    CHECK (type <> 'transfer' OR (to_account_id IS NOT NULL AND to_account_id <> account_id))
  );
  CREATE INDEX transactions_date ON transactions(date);

  -- Paid or skipped occurrences. The unique key makes a double payment impossible;
  -- deleting the payment transaction deletes the record, so the occurrence is due again.
  CREATE TABLE occurrence_records (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recurring_id INTEGER NOT NULL REFERENCES recurrings(id) ON DELETE CASCADE,
    due_date TEXT NOT NULL,
    status TEXT NOT NULL CHECK (status IN ('paid','skipped')),
    transaction_id INTEGER REFERENCES transactions(id) ON DELETE CASCADE,
    UNIQUE (recurring_id, due_date)
  );

  CREATE TABLE settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
  `,
  // v2: multi-currency. Existing data was all in Ariary, so accounts default to MGA.
  // recurrings is rebuilt (SQLite cannot drop a CHECK) to allow any currency and an
  // optional fixed rate; the old Ariary rates of EUR/USD recurrings are kept.
  `
  ALTER TABLE accounts ADD COLUMN currency TEXT NOT NULL DEFAULT 'MGA';
  ALTER TABLE transactions ADD COLUMN to_amount INTEGER CHECK (to_amount IS NULL OR to_amount > 0);

  CREATE TABLE recurrings_v2 (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK (amount > 0),
    currency TEXT NOT NULL,
    rate REAL CHECK (rate IS NULL OR rate > 0),
    rate_currency TEXT,
    frequency TEXT NOT NULL CHECK (frequency IN ('weekly','monthly','quarterly','yearly')),
    start_date TEXT NOT NULL,
    end_date TEXT,
    account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    category TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    remind_days_before INTEGER NOT NULL DEFAULT 2,
    created_at TEXT NOT NULL,
    CHECK ((rate IS NULL) = (rate_currency IS NULL))
  );
  INSERT INTO recurrings_v2 (id, name, amount, currency, rate, rate_currency, frequency, start_date, end_date,
    account_id, category, active, remind_days_before, created_at)
  SELECT id, name, amount, currency,
    CASE WHEN currency = 'MGA' THEN NULL ELSE rate END,
    CASE WHEN currency = 'MGA' THEN NULL ELSE 'MGA' END,
    frequency, start_date, end_date, account_id, category, active, remind_days_before, created_at
  FROM recurrings;
  DROP TABLE recurrings;
  ALTER TABLE recurrings_v2 RENAME TO recurrings;

  -- Last downloaded exchange rates: units of each currency for one unit of base.
  CREATE TABLE exchange_rates (
    currency TEXT PRIMARY KEY,
    rate REAL NOT NULL CHECK (rate > 0)
  );
  CREATE TABLE exchange_meta (
    id INTEGER PRIMARY KEY CHECK (id = 1),
    base TEXT NOT NULL,
    source TEXT NOT NULL,
    rates_date TEXT NOT NULL,
    fetched_at TEXT NOT NULL
  );

  -- People who already use the app skip the onboarding.
  INSERT INTO settings (key, value) SELECT 'onboarded', '1' WHERE EXISTS (SELECT 1 FROM accounts);
  `,
  // v3: bank counter rates (MCB), in Ariary for one unit of each currency.
  `
  CREATE TABLE bank_rates (
    bank TEXT NOT NULL,
    currency TEXT NOT NULL,
    buy REAL NOT NULL CHECK (buy > 0),
    sell REAL NOT NULL CHECK (sell > 0),
    PRIMARY KEY (bank, currency)
  );
  CREATE TABLE bank_rates_meta (
    bank TEXT PRIMARY KEY,
    rates_date TEXT NOT NULL,
    fetched_at TEXT NOT NULL
  );
  `,
  // v4: incomes and expenses typed in a foreign currency keep the typed amount and the
  // rate (amount stays the converted value, so balances need nothing). Every rate seen
  // is kept per publication day, so an operation is converted at the rate of its date.
  `
  ALTER TABLE transactions ADD COLUMN original_currency TEXT;
  ALTER TABLE transactions ADD COLUMN original_amount INTEGER CHECK (original_amount IS NULL OR original_amount > 0);
  ALTER TABLE transactions ADD COLUMN rate REAL CHECK (rate IS NULL OR rate > 0);
  ALTER TABLE transactions ADD COLUMN rate_date TEXT;

  -- fetched_on: last day these rates were the latest ones, so they were in force from date to fetched_on.
  CREATE TABLE rate_days (
    date TEXT PRIMARY KEY,
    base TEXT NOT NULL,
    fetched_on TEXT NOT NULL
  );
  CREATE TABLE rate_history (
    date TEXT NOT NULL REFERENCES rate_days(date) ON DELETE CASCADE,
    currency TEXT NOT NULL,
    rate REAL NOT NULL CHECK (rate > 0),
    PRIMARY KEY (date, currency)
  );
  CREATE TABLE bank_rate_days (
    bank TEXT NOT NULL,
    date TEXT NOT NULL,
    fetched_on TEXT NOT NULL,
    PRIMARY KEY (bank, date)
  );
  CREATE TABLE bank_rate_history (
    bank TEXT NOT NULL,
    date TEXT NOT NULL,
    currency TEXT NOT NULL,
    buy REAL NOT NULL CHECK (buy > 0),
    sell REAL NOT NULL CHECK (sell > 0),
    PRIMARY KEY (bank, date, currency),
    FOREIGN KEY (bank, date) REFERENCES bank_rate_days(bank, date) ON DELETE CASCADE
  );

  -- The rates already cached start the history.
  INSERT INTO rate_days (date, base, fetched_on) SELECT rates_date, base, max(rates_date, substr(fetched_at, 1, 10)) FROM exchange_meta;
  INSERT INTO rate_history (date, currency, rate) SELECT m.rates_date, r.currency, r.rate FROM exchange_rates r, exchange_meta m;
  INSERT INTO bank_rate_days (bank, date, fetched_on) SELECT bank, rates_date, max(rates_date, substr(fetched_at, 1, 10)) FROM bank_rates_meta;
  INSERT INTO bank_rate_history (bank, date, currency, buy, sell)
    SELECT b.bank, m.rates_date, b.currency, b.buy, b.sell FROM bank_rates b JOIN bank_rates_meta m ON m.bank = b.bank;
  `,
  // v5: money lent to clients and their repayments. A separate ledger: accounts are not touched.
  `
  CREATE TABLE loans (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    borrower TEXT NOT NULL,
    principal INTEGER NOT NULL CHECK (principal > 0),
    interest_rate REAL NOT NULL DEFAULT 0 CHECK (interest_rate >= 0),
    currency TEXT NOT NULL DEFAULT 'MGA',
    start_date TEXT NOT NULL,
    due_date TEXT,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE TABLE loan_repayments (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    loan_id INTEGER NOT NULL REFERENCES loans(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL CHECK (amount > 0),
    date TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX loan_repayments_loan ON loan_repayments(loan_id);
  `,
  // v6: recurring transfers between two accounts. Existing recurrings stay expenses.
  `
  ALTER TABLE recurrings ADD COLUMN kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense','transfer'));
  ALTER TABLE recurrings ADD COLUMN to_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL;
  `,
  // v7: photo of a scanned invoice, kept only when the user asks (downscaled JPEG data URI),
  // shared by the expenses created from it. Existing transactions have none.
  `
  CREATE TABLE invoices (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    image TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  ALTER TABLE transactions ADD COLUMN invoice_id INTEGER REFERENCES invoices(id) ON DELETE SET NULL;
  `,
  // v8: fixed incomes (salary, rent received), received by hand like expenses are paid.
  // recurrings is rebuilt (SQLite cannot alter a CHECK) with the same ids, so payments
  // and records keep pointing to it; existing rows stay expenses or transfers.
  `
  CREATE TABLE recurrings_v8 (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    kind TEXT NOT NULL DEFAULT 'expense' CHECK (kind IN ('expense','income','transfer')),
    name TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK (amount > 0),
    currency TEXT NOT NULL,
    rate REAL CHECK (rate IS NULL OR rate > 0),
    rate_currency TEXT,
    frequency TEXT NOT NULL CHECK (frequency IN ('weekly','monthly','quarterly','yearly')),
    start_date TEXT NOT NULL,
    end_date TEXT,
    account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    to_account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    category TEXT NOT NULL,
    active INTEGER NOT NULL DEFAULT 1,
    remind_days_before INTEGER NOT NULL DEFAULT 2,
    created_at TEXT NOT NULL,
    CHECK ((rate IS NULL) = (rate_currency IS NULL))
  );
  INSERT INTO recurrings_v8 (id, kind, name, amount, currency, rate, rate_currency, frequency, start_date, end_date,
    account_id, to_account_id, category, active, remind_days_before, created_at)
  SELECT id, kind, name, amount, currency, rate, rate_currency, frequency, start_date, end_date,
    account_id, to_account_id, category, active, remind_days_before, created_at
  FROM recurrings;
  DROP TABLE recurrings;
  ALTER TABLE recurrings_v8 RENAME TO recurrings;
  `,
  // v9: savings goals and the money set aside for them (negative = taken back).
  // A separate ledger, like loans: accounts are not touched.
  `
  CREATE TABLE goals (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    target_amount INTEGER NOT NULL CHECK (target_amount > 0),
    currency TEXT NOT NULL DEFAULT 'MGA',
    start_date TEXT NOT NULL,
    target_date TEXT NOT NULL CHECK (target_date > start_date),
    account_id INTEGER REFERENCES accounts(id) ON DELETE SET NULL,
    note TEXT NOT NULL DEFAULT '',
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  CREATE TABLE goal_contributions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    goal_id INTEGER NOT NULL REFERENCES goals(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL CHECK (amount <> 0),
    date TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  CREATE INDEX goal_contributions_goal ON goal_contributions(goal_id);
  `,
  // v10: bank credits the user repays with a fixed monthly payment. A separate ledger:
  // nothing per payment, accounts are not touched; the optional recurring is its due date.
  `
  CREATE TABLE credits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    bank TEXT NOT NULL,
    principal INTEGER NOT NULL CHECK (principal > 0),
    currency TEXT NOT NULL DEFAULT 'MGA',
    disbursement_date TEXT NOT NULL,
    first_payment_date TEXT NOT NULL CHECK (first_payment_date > disbursement_date),
    last_payment_date TEXT NOT NULL CHECK (last_payment_date >= first_payment_date),
    monthly_payment INTEGER NOT NULL CHECK (monthly_payment > 0),
    annual_rate REAL CHECK (annual_rate IS NULL OR annual_rate >= 0),
    deferral_capitalized INTEGER NOT NULL DEFAULT 1,
    bank_remaining INTEGER CHECK (bank_remaining IS NULL OR bank_remaining >= 0),
    bank_remaining_date TEXT,
    recurring_id INTEGER REFERENCES recurrings(id) ON DELETE SET NULL,
    note TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );
  `,
  // v11: early repayment penalty of a credit, in percent of the capital repaid ahead.
  `
  ALTER TABLE credits ADD COLUMN prepayment_penalty REAL
    CHECK (prepayment_penalty IS NULL OR (prepayment_penalty >= 0 AND prepayment_penalty <= 100));
  `,
  // v12: family sync (docs/sync-famille.md). Every synced row gets a global uid (the integer
  // id stays local to the phone); triggers note each change in sync_rows with a hybrid logical
  // clock, only while sync is enabled and not while a remote change is being applied.
  v12(),
  // v13: what the sync engine keeps between two pulls. sync_pending: received records waiting
  // for a parent, or parent deletions waiting for the end of the pull (saved with the cursor,
  // so a crash loses none). sync_conflicts: payments of this phone dropped because the same due
  // date was paid on another one (banner, "keep anyway"). Status of the last sync in sync_state.
  `
  CREATE TABLE sync_pending (
    tbl TEXT NOT NULL,
    uid TEXT NOT NULL,
    record TEXT NOT NULL,
    PRIMARY KEY (tbl, uid)
  ) WITHOUT ROWID;
  CREATE TABLE sync_conflicts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    recurring_name TEXT NOT NULL,
    due_date TEXT NOT NULL,
    payment TEXT,
    created_at TEXT NOT NULL
  );
  ALTER TABLE sync_state ADD COLUMN last_sync TEXT;
  ALTER TABLE sync_state ADD COLUMN last_error TEXT;
  ALTER TABLE sync_state ADD COLUMN blocked_schema INTEGER;
  `,
  // v14: projects (a house, a car) and the expenses that belong to them (docs/projets-depenses.md).
  // A project is not a ledger: its expenses are ordinary transactions, they debit their account.
  // Deleting a project keeps its expenses, unlinked. Synced like the v12 tables.
  `
  CREATE TABLE projects (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    start_date TEXT NOT NULL,
    end_date TEXT CHECK (end_date IS NULL OR end_date >= start_date),
    budget INTEGER CHECK (budget IS NULL OR budget > 0),
    currency TEXT NOT NULL DEFAULT 'MGA',
    note TEXT NOT NULL DEFAULT '',
    archived INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );
  ALTER TABLE transactions ADD COLUMN project_id INTEGER REFERENCES projects(id) ON DELETE SET NULL;
  CREATE INDEX transactions_project ON transactions(project_id) WHERE project_id IS NOT NULL;
  ${syncTriggers('projects')}
  `,
];

export async function migrate(db: SQLiteDatabase): Promise<void> {
  await db.execAsync('PRAGMA journal_mode = WAL;');
  const row = await db.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
  let version = row?.user_version ?? 0;
  // Rebuilding a table with foreign keys on would cascade the implicit DELETE of
  // DROP TABLE to payments and records: keep them off while migrating (the pragma
  // has no effect inside a transaction) and check integrity before committing.
  await db.execAsync('PRAGMA foreign_keys = OFF;');
  try {
    while (version < MIGRATIONS.length) {
      await db.withTransactionAsync(async () => {
        await db.execAsync(MIGRATIONS[version]);
        const broken = await db.getAllAsync('PRAGMA foreign_key_check');
        if (broken.length) throw new Error(`migration ${version + 1} breaks foreign keys`);
        await db.execAsync(`PRAGMA user_version = ${version + 1}`);
      });
      version++;
    }
  } finally {
    await db.execAsync('PRAGMA foreign_keys = ON;');
  }
}
