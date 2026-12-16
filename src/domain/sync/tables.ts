/**
 * What travels between the phones of a family (docs/sync-famille.md §2): the synced tables,
 * their columns (id and uid excepted) and foreign keys, in topological order (parents first).
 * Must follow the SQLite schema: a test compares them.
 */

export type SyncTable =
  | 'invoices'
  | 'accounts'
  | 'loans'
  | 'goals'
  | 'recurrings'
  | 'loan_repayments'
  | 'goal_contributions'
  | 'credits'
  | 'projects'
  | 'transactions'
  | 'occurrence_records'
  | 'settings';

/** What SQLite does to the child when the parent row is deleted. */
export type OnDelete = 'restrict' | 'cascade' | 'setNull';

export interface ForeignKey {
  /** Local column, e.g. account_id; on the wire it is the parent's uid under `field` (account_uid). */
  column: string;
  field: string;
  table: SyncTable;
  onDelete: OnDelete;
}

export interface TableSpec {
  name: SyncTable;
  /** Columns sent as they are. */
  columns: string[];
  fks: ForeignKey[];
}

const fk = (column: string, table: SyncTable, onDelete: OnDelete): ForeignKey => ({
  column,
  field: column.replace(/_id$/, '_uid'),
  table,
  onDelete,
});

export const SYNC_TABLES: TableSpec[] = [
  { name: 'invoices', columns: ['image', 'created_at'], fks: [] },
  {
    name: 'accounts',
    columns: ['name', 'type', 'color', 'currency', 'initial_balance', 'archived', 'created_at'],
    fks: [],
  },
  {
    name: 'loans',
    columns: ['borrower', 'principal', 'interest_rate', 'currency', 'start_date', 'due_date', 'note', 'created_at'],
    fks: [],
  },
  {
    name: 'goals',
    columns: ['name', 'target_amount', 'currency', 'start_date', 'target_date', 'note', 'archived', 'created_at'],
    fks: [fk('account_id', 'accounts', 'setNull')],
  },
  {
    name: 'recurrings',
    columns: [
      'kind',
      'name',
      'amount',
      'currency',
      'rate',
      'rate_currency',
      'frequency',
      'start_date',
      'end_date',
      'category',
      'active',
      'remind_days_before',
      'created_at',
    ],
    fks: [fk('account_id', 'accounts', 'setNull'), fk('to_account_id', 'accounts', 'setNull')],
  },
  {
    name: 'loan_repayments',
    columns: ['amount', 'date', 'note', 'created_at'],
    fks: [fk('loan_id', 'loans', 'cascade')],
  },
  {
    name: 'goal_contributions',
    columns: ['amount', 'date', 'note', 'created_at'],
    fks: [fk('goal_id', 'goals', 'cascade')],
  },
  {
    name: 'credits',
    columns: [
      'bank',
      'principal',
      'currency',
      'disbursement_date',
      'first_payment_date',
      'last_payment_date',
      'monthly_payment',
      'annual_rate',
      'deferral_capitalized',
      'bank_remaining',
      'bank_remaining_date',
      'prepayment_penalty',
      'note',
      'created_at',
    ],
    fks: [fk('recurring_id', 'recurrings', 'setNull')],
  },
  {
    name: 'projects',
    columns: ['name', 'start_date', 'end_date', 'budget', 'currency', 'note', 'archived', 'created_at'],
    fks: [],
  },
  {
    name: 'transactions',
    columns: [
      'type',
      'amount',
      'fee',
      'to_amount',
      'category',
      'note',
      'date',
      'created_at',
      'original_currency',
      'original_amount',
      'rate',
      'rate_date',
    ],
    fks: [
      fk('account_id', 'accounts', 'restrict'),
      fk('to_account_id', 'accounts', 'restrict'),
      fk('recurring_id', 'recurrings', 'setNull'),
      fk('invoice_id', 'invoices', 'setNull'),
      // A project deleted on another phone leaves the expense on its account, unlinked.
      fk('project_id', 'projects', 'setNull'),
    ],
  },
  {
    name: 'occurrence_records',
    columns: ['due_date', 'status'],
    fks: [fk('recurring_id', 'recurrings', 'cascade'), fk('transaction_id', 'transactions', 'cascade')],
  },
  // Keyed by name: the uid is the key. Only the shared ones travel.
  { name: 'settings', columns: ['value'], fks: [] },
];

/** Settings shared by the family (docs §2); PIN, theme, language, notifications… stay on the phone. */
export const SHARED_SETTINGS = ['currency', 'ratesSource', 'excludeSavings', 'reserveGoals', 'lowBudgetThreshold'];

const BY_NAME = new Map(SYNC_TABLES.map((s) => [s.name, s]));

export const tableSpec = (name: SyncTable): TableSpec => BY_NAME.get(name)!;

export const isSyncTable = (v: unknown): v is SyncTable => typeof v === 'string' && BY_NAME.has(v as SyncTable);

/** Position in the topological order: parents before children. */
export const tableRank = (name: SyncTable): number => SYNC_TABLES.indexOf(tableSpec(name));

/** Foreign keys pointing to a table, with the table holding them. */
export function referencing(name: SyncTable): { table: SyncTable; fk: ForeignKey }[] {
  return SYNC_TABLES.flatMap((s) => s.fks.filter((f) => f.table === name).map((f) => ({ table: s.name, fk: f })));
}
