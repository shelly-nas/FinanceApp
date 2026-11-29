import { test, describe, before, beforeEach, after } from 'node:test';
import assert from 'node:assert/strict';
import dbContext from '@/context/dbContext';
import { ensureSchema } from '@/__tests__/schema';
import {
  defaultSyncSince,
  getTransactionSource,
  registerTransactionSource,
  syncTransactions,
  unregisterTransactionSource,
  TransactionSource,
} from '@/managers/transactionSources';
import { ParsedRow } from '@/utils/parseBankRow';
import '@/__tests__/teardown';

// A bank connection delivers rows without a CSV. They must go through the same
// import as an upload - categorised, deduplicated - or a synced period and an
// uploaded export of it would end up stored twice.
const hasDatabase = Boolean(process.env.DB_HOST && process.env.DB_NAME);

const ACCOUNT = 'NL00SYNC0000000001';

const row = (overrides: Partial<ParsedRow> = {}): ParsedRow => ({
  date_str: '2026-11-02',
  name_description: 'Albert Heijn 1234',
  account: ACCOUNT,
  counterparty: null,
  debit_credit: 'Debit',
  amount: 23.4,
  notifications: 'Betaalautomaat',
  ...overrides,
});

/** A source that returns a fixed set of rows and records what it was asked. */
const fakeSource = (rows: ParsedRow[]) => {
  const calls: Date[] = [];
  const source: TransactionSource = {
    name: 'fake-bank',
    fetchTransactions: async (since) => {
      calls.push(since);
      return rows.map((r) => ({ ...r }));
    },
  };
  return { source, calls };
};

describe('transaction sources', () => {
  after(() => unregisterTransactionSource('fake-bank'));

  test('finds a registered source by name', () => {
    const { source } = fakeSource([]);
    registerTransactionSource(source);
    assert.equal(getTransactionSource('fake-bank'), source);
  });

  test('knows no source that was never registered', () => {
    assert.equal(getTransactionSource('no-such-bank'), undefined);
  });

  test('syncs the last 90 days by default', () => {
    const since = defaultSyncSince(new Date('2026-11-29T12:00:00Z'));
    assert.equal(since.toISOString().slice(0, 10), '2026-08-31');
  });
});

describe('syncing transactions', { skip: !hasDatabase && 'no database configured' }, () => {
  before(async () => {
    await ensureSchema();
    const client = await dbContext.connect();
    try {
      await client.query(`
        INSERT INTO categories (category_name, color, category_type, income_outcome) VALUES
          ('Boodschappen', '#8cc2b3', 'Vast', 'Uitgaven')
        ON CONFLICT (category_name) DO NOTHING;
      `);
    } finally {
      client.release();
    }
  });

  beforeEach(async () => {
    const client = await dbContext.connect();
    try {
      await client.query('TRUNCATE transfers, transaction_tags, transactions RESTART IDENTITY CASCADE');
    } finally {
      client.release();
    }
  });

  test('passes the requested start date to the source', async () => {
    const { source, calls } = fakeSource([]);
    const since = new Date('2026-10-01T00:00:00Z');
    await syncTransactions(source, since);
    assert.deepEqual(calls, [since]);
  });

  test('stores and categorises what the source delivers', async () => {
    const { source } = fakeSource([row()]);
    const result = await syncTransactions(source, new Date('2026-10-01'));

    assert.equal(result.imported, 1);
    assert.equal(result.skipped, 0);
    const stored = await dbContext.pool.query('SELECT category FROM transactions WHERE id = $1', [result.createdIds[0]]);
    assert.equal(stored.rows[0].category, 'Boodschappen');
  });

  test('skips rows an earlier sync already stored', async () => {
    // Every sync asks for the last 90 days, so consecutive syncs overlap almost
    // entirely; only the new rows may be added.
    await syncTransactions(fakeSource([row()]).source, new Date('2026-10-01'));
    const second = await syncTransactions(
      fakeSource([row(), row({ date_str: '2026-11-03', amount: 5 })]).source,
      new Date('2026-10-01'),
    );

    assert.equal(second.imported, 1);
    assert.equal(second.skipped, 1);
  });
});
