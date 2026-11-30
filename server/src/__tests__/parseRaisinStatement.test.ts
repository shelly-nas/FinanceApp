import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { parseRaisinStatement } from '@/utils/parseRaisinStatement';

// Raisin only offers a PDF statement. Its text, as pdf-parse extracts it, has
// one transaction per line with an amount and the balance after it, but no
// column saying which way the money went - the balance has to tell. A misread
// direction turns a withdrawal into income, so the balances are checked as a
// chain and the statement is refused rather than imported half-right.

const statement = (rows: string[], end = '0,00') => [
  'Resurs Bank',
  'Pagina 1 van 2',
  'Rekening-ID: TEST_000_000_000_001',
  'Account-ID',
  'Looptijd/Product: Spaarrekening',
  'Valutadatum',
  'Value date',
  '08.02.2025 Saldo startdatum 40.000,00',
  ...rows,
  'Note: This document has been created electronically at 29.11.2026.',
  `29.11.2026 Saldo einddatum ${end}`,
].join('\n');

const full = statement([
  '01.04.2025 Rentebijschrijving 139,66 40.139,66',
  '12.01.2026 Storting 5.038,92 45.178,58',
  '02.06.2026 Opname 45.178,58 0,00',
]);

describe('Raisin statement', () => {
  test('reads every transaction between the opening and closing balance', () => {
    const rows = parseRaisinStatement(full);
    assert.equal(rows.length, 3);
    assert.deepEqual(rows.map((r) => r.date_str), ['2025-04-01', '2026-01-12', '2026-06-02']);
  });

  test('files the rows under the account id on the statement', () => {
    assert.ok(parseRaisinStatement(full).every((r) => r.account === 'TEST_000_000_000_001'));
  });

  test('takes the direction from the balance: interest and deposits in, withdrawals out', () => {
    assert.deepEqual(
      parseRaisinStatement(full).map((r) => [r.name_description, r.debit_credit, r.amount]),
      [
        ['Rentebijschrijving', 'Credit', 139.66],
        ['Storting', 'Credit', 5038.92],
        ['Opname', 'Debit', 45178.58],
      ],
    );
  });

  test('does not import the opening and closing balance lines', () => {
    assert.ok(parseRaisinStatement(full).every((r) => !/Saldo/.test(r.name_description ?? '')));
  });

  test('refuses a statement whose balances do not add up', () => {
    // 139,66 on top of 40.000,00 is not 40.200,00: a line was misread or lost.
    assert.throws(
      () => parseRaisinStatement(statement(['01.04.2025 Rentebijschrijving 139,66 40.200,00'], '40.200,00')),
      /does not add up/,
    );
  });

  test('refuses a statement whose closing balance differs from the last row', () => {
    assert.throws(
      () => parseRaisinStatement(statement(['01.04.2025 Rentebijschrijving 139,66 40.139,66'], '40.000,00')),
      /closing balance/,
    );
  });

  test('refuses a document that is not a Raisin statement', () => {
    assert.throws(() => parseRaisinStatement('Some other PDF\nwith text'), /not a Raisin statement/);
  });
});
