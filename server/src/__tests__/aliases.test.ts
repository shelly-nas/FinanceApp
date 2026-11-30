import { test, describe, before, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import dbContext from '@/context/dbContext';
import { ensureSchema } from '@/__tests__/schema';
import FinanceManager from '@/managers/financeManager';
import '@/__tests__/teardown';

// One account, several numbers. Raisin's statement names a savings account by
// an internal id, the bank paying into it by an IBAN; DEGIRO's export names no
// account at all. Each must end up as one account with one number, or the
// transaction list mixes them and transfers between own accounts count as
// spending.
const hasDatabase = Boolean(process.env.DB_HOST && process.env.DB_NAME);

const PREFIX = 'NL00ALIA';

const row = (overrides: Partial<any> = {}) => ({
  date_str: '2026-08-15',
  name_description: 'Storting',
  account: `${PREFIX}0000000001`,
  counterparty: null,
  category: null,
  debit_credit: 'Credit',
  amount: 100,
  notifications: null,
  ...overrides,
});

const storedRows = async () =>
  (await dbContext.pool.query('SELECT account, counterparty, is_internal FROM transactions ORDER BY id')).rows;

const savings = (details: string, aliases: string[]) =>
  FinanceManager.createAccount({
    account_type: 'Savings Account',
    account_name: `Savings ${details}`,
    details,
    balance_when_created: 0,
    aliases,
  });

describe('account aliases', { skip: !hasDatabase && 'no database configured' }, () => {
  before(async () => {
    await ensureSchema();
    await dbContext.pool.query(`
      INSERT INTO categories (category_name, color, category_type, income_outcome) VALUES
        ('Overboekingen', '#c2b2d1', 'Variabel', 'Uitgaven')
      ON CONFLICT (category_name) DO NOTHING;
    `);
  });

  beforeEach(async () => {
    const client = await dbContext.connect();
    try {
      await client.query('TRUNCATE transfers, transaction_tags, transactions RESTART IDENTITY CASCADE');
      await client.query('DELETE FROM accounts WHERE details LIKE $1 OR details LIKE $2', [`${PREFIX}%`, 'ALIAS_%']);
    } finally {
      client.release();
    }
  });

  test('stores an imported row under the account\'s own number, not the alias', async () => {
    await savings(`${PREFIX}0000000001`, ['ALIAS_RAISIN_1']);
    await FinanceManager.addTransactions([row({ account: 'ALIAS_RAISIN_1' })]);

    assert.equal((await storedRows())[0].account, `${PREFIX}0000000001`);
  });

  test('recognises a payment to an alias as a transfer to an own account', async () => {
    // DEGIRO's export carries no account number; the bank paying into it
    // names the broker's IBAN. With 'DEGIRO' as an alias, both are one account.
    await savings(`${PREFIX}0000000002`, ['ALIAS_BROKER']);
    const { createdIds } = await FinanceManager.addTransactions([
      row({ account: `${PREFIX}0000000009`, counterparty: 'alias_broker', debit_credit: 'Debit' }),
    ]);
    const marked = await FinanceManager.markCounterpartyTransfers(createdIds);

    assert.equal((await storedRows())[0].counterparty, `${PREFIX}0000000002`);
    assert.deepEqual(marked, createdIds);
  });

  test('moves transactions imported before the alias was known', async () => {
    await FinanceManager.addTransactions([row({ account: 'ALIAS_RAISIN_3' })]);
    await savings(`${PREFIX}0000000003`, ['ALIAS_RAISIN_3']);

    assert.equal((await storedRows())[0].account, `${PREFIX}0000000003`);
  });

  test('still recognises a re-imported file after its rows moved to the account\'s number', async () => {
    // The duplicate check uses the number as the file gives it, so moving rows
    // to the account's own number must not make the next upload of the same
    // statement import them a second time.
    const statement = [row({ account: 'ALIAS_RAISIN_4' }), row({ account: 'ALIAS_RAISIN_4', amount: 5 })];
    await FinanceManager.addTransactions(statement.map((r) => ({ ...r })));
    await savings(`${PREFIX}0000000004`, ['ALIAS_RAISIN_4']);

    const again = await FinanceManager.addTransactions(statement.map((r) => ({ ...r })));
    assert.equal(again.imported, 0);
    assert.equal(again.skipped, 2);
  });

  test('makes an alias the account\'s number, carrying its transactions along', async () => {
    const account = await savings('ALIAS_RAISIN_5', []);
    await FinanceManager.addTransactions([
      row({ account: 'ALIAS_RAISIN_5' }),
      row({ account: `${PREFIX}0000000008`, counterparty: 'ALIAS_RAISIN_5', debit_credit: 'Debit' }),
    ]);

    await FinanceManager.updateAccount(String(account.id), {
      details: `${PREFIX}0000000005`,
      aliases: ['ALIAS_RAISIN_5'],
    });

    const updated = (await FinanceManager.getAccounts()).find((a: any) => a.id === account.id);
    assert.equal(updated.details, `${PREFIX}0000000005`);
    assert.deepEqual(updated.aliases, ['ALIAS_RAISIN_5']);
    const rows = await storedRows();
    assert.equal(rows[0].account, `${PREFIX}0000000005`);
    assert.equal(rows[1].counterparty, `${PREFIX}0000000005`, 'payments to it follow as well');
  });

  test('refuses an alias that already belongs to another account', async () => {
    await savings(`${PREFIX}0000000006`, ['ALIAS_SHARED']);
    await assert.rejects(
      () => savings(`${PREFIX}0000000007`, ['alias_shared']),
      (error: any) => error.code === 'IDENTIFIER_TAKEN',
    );
  });

  test('refuses an alias that is another account\'s own number', async () => {
    await savings(`${PREFIX}0000000010`, []);
    const other = await savings(`${PREFIX}0000000011`, []);
    await assert.rejects(
      () => FinanceManager.updateAccount(String(other.id), { aliases: [`${PREFIX}0000000010`] }),
      (error: any) => error.code === 'IDENTIFIER_TAKEN',
    );
  });
});
