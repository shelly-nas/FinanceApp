import { test, describe, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import dbContext from '@/context/dbContext';
import { ensureSchema } from '@/__tests__/schema';
import FinanceManager from '@/managers/financeManager';
import '@/__tests__/teardown';

// Deleting is how a wrongly imported file is undone, and the scan is how
// transfers are caught up after the accounts changed outside the app's own
// screens. Both decide what counts as spending.
const hasDatabase = Boolean(process.env.DB_HOST && process.env.DB_NAME);

const CHECKING = 'NL00DELE0000000001';
const SAVINGS = 'NL00DELE0000000002';

const row = (overrides: Partial<any> = {}) => ({
  date_str: '2026-09-01',
  name_description: 'Spaarstorting',
  account: CHECKING,
  counterparty: null,
  category: null,
  debit_credit: 'Debit',
  amount: 250,
  notifications: null,
  ...overrides,
});

const stored = async (id: number) =>
  (await dbContext.pool.query('SELECT is_internal, category FROM transactions WHERE id = $1', [id])).rows[0];

describe('deleting transactions', { skip: !hasDatabase && 'no database configured' }, () => {
  before(async () => {
    await ensureSchema();
    await dbContext.pool.query(`
      INSERT INTO categories (category_name, color, category_type, income_outcome) VALUES
        ('Overboekingen', '#c2b2d1', 'Variabel', 'Uitgaven')
      ON CONFLICT (category_name) DO NOTHING;
    `);
  });

  beforeEach(async () => {
    await dbContext.pool.query('TRUNCATE transfers, transaction_tags, transactions RESTART IDENTITY CASCADE');
    await dbContext.pool.query('DELETE FROM accounts WHERE details LIKE $1', ['NL00DELE%']);
  });

  test('deletes the selected rows and nothing else', async () => {
    const { createdIds } = await FinanceManager.addTransactions([row(), row({ amount: 10 }), row({ amount: 20 })]);
    const deleted = await FinanceManager.deleteTransactions([createdIds[0], createdIds[2]]);

    assert.equal(deleted.length, 2);
    const left = await dbContext.pool.query('SELECT id FROM transactions');
    assert.deepEqual(left.rows.map((r: any) => r.id), [createdIds[1]]);
  });

  test('releases the other half of a confirmed transfer', async () => {
    const { createdIds: [from, to] } = await FinanceManager.addTransactions([
      row(),
      row({ account: SAVINGS, debit_credit: 'Credit' }),
    ]);
    await FinanceManager.confirmTransfer(from, to, 'amount');

    await FinanceManager.deleteTransactions([from]);

    assert.deepEqual(await stored(to), { is_internal: null, category: null });
  });

  test('lets a re-import bring a deleted row back', async () => {
    // The import hash goes with the row, so undoing a delete is importing the
    // file again.
    const { createdIds } = await FinanceManager.addTransactions([row()]);
    await FinanceManager.deleteTransactions(createdIds);

    const again = await FinanceManager.addTransactions([row()]);
    assert.equal(again.imported, 1);
  });
});

describe('rescanning counterparties', { skip: !hasDatabase && 'no database configured' }, () => {
  beforeEach(async () => {
    await dbContext.pool.query('TRUNCATE transfers, transaction_tags, transactions RESTART IDENTITY CASCADE');
    await dbContext.pool.query('DELETE FROM accounts WHERE details LIKE $1', ['NL00DELE%']);
  });

  test('marks rows whose counterparty became an own account outside the accounts page', async () => {
    const { createdIds } = await FinanceManager.addTransactions([row({ counterparty: SAVINGS })]);
    // Straight into the table, as a restore or a manual fix would: nothing
    // ran the scan.
    await dbContext.pool.query(
      `INSERT INTO accounts (account_type, account_name, details, balance_when_created) VALUES ('Savings Account', 'Spaar', $1, 0)`,
      [SAVINGS],
    );

    const marked = await FinanceManager.rescanCounterparties();

    assert.deepEqual(marked, createdIds);
    assert.deepEqual(await stored(createdIds[0]), { is_internal: true, category: 'Overboekingen' });
  });

  test('recognises a counterparty stored under an alias', async () => {
    const { createdIds } = await FinanceManager.addTransactions([row({ counterparty: 'ALIAS_DELE_1' })]);
    await dbContext.pool.query(
      `INSERT INTO accounts (account_type, account_name, details, balance_when_created, aliases)
       VALUES ('Savings Account', 'Spaar', $1, 0, ARRAY['ALIAS_DELE_1'])`,
      [SAVINGS],
    );

    assert.deepEqual(await FinanceManager.rescanCounterparties(), createdIds);
  });

  test('leaves a row the user marked "not a transfer" alone', async () => {
    const { createdIds } = await FinanceManager.addTransactions([row({ counterparty: SAVINGS })]);
    await FinanceManager.setInternal(createdIds[0], false);
    await dbContext.pool.query(
      `INSERT INTO accounts (account_type, account_name, details, balance_when_created) VALUES ('Savings Account', 'Spaar', $1, 0)`,
      [SAVINGS],
    );

    assert.deepEqual(await FinanceManager.rescanCounterparties(), []);
  });
});
