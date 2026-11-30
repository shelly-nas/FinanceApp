import { ParsedRow, parseDutchAmount } from '@/utils/parseBankRow';

/**
 * The transactions on a Raisin account statement, from the PDF's text.
 *
 * Raisin offers no CSV, only a PDF. In its text every transaction is one line -
 * `01.04.2025 Rentebijschrijving 139,66 40.139,66` - holding the amount and the
 * balance after it, but nothing that says which way the money went. The
 * direction therefore comes from the balance: up is a credit, down a debit.
 *
 * Every row is checked against that balance chain, from the opening to the
 * closing balance. A statement that does not add up is refused as a whole
 * rather than imported with a row missing or turned the wrong way round.
 */

const DATE = String.raw`(\d{2})\.(\d{2})\.(\d{4})`;
const AMOUNT = String.raw`(-?[\d.]+,\d{2})`;

const ACCOUNT_LINE = /Rekening-ID:\s*(\S+)/;
const OPENING_LINE = new RegExp(String.raw`^${DATE}\s+Saldo startdatum\s+${AMOUNT}\s*$`);
const CLOSING_LINE = new RegExp(String.raw`^${DATE}\s+Saldo einddatum\s+${AMOUNT}\s*$`);
const ROW_LINE = new RegExp(String.raw`^${DATE}\s+(.+?)\s+${AMOUNT}\s+${AMOUNT}\s*$`);

const cents = (value: string) => Math.round(parseDutchAmount(value) * 100);

export function parseRaisinStatement(text: string): ParsedRow[] {
  const lines = text.split(/\r?\n/).map((line) => line.trim());

  const account = lines.map((line) => ACCOUNT_LINE.exec(line)?.[1]).find(Boolean);
  const opening = lines.map((line) => OPENING_LINE.exec(line)).find(Boolean);
  if (!account || !opening) {
    throw new Error('This is not a Raisin statement: no account id or opening balance found.');
  }

  let balance = cents(opening[4]);
  const rows: ParsedRow[] = [];

  for (const line of lines) {
    if (OPENING_LINE.test(line) || CLOSING_LINE.test(line)) continue;
    const match = ROW_LINE.exec(line);
    if (!match) continue;

    const [, day, month, year, description, amountText, balanceText] = match;
    const amount = cents(amountText);
    const after = cents(balanceText);

    if (Math.abs(after - balance) !== Math.abs(amount)) {
      throw new Error(
        `The statement does not add up at ${day}.${month}.${year} ${description}: ` +
        'the balance does not change by the amount.',
      );
    }

    rows.push({
      date_str: `${year}-${month}-${day}`,
      name_description: description.replace(/\s+/g, ' '),
      account,
      counterparty: null,
      debit_credit: after < balance ? 'Debit' : 'Credit',
      amount: Math.abs(amount) / 100,
      notifications: null,
    });
    balance = after;
  }

  const closing = lines.map((line) => CLOSING_LINE.exec(line)).find(Boolean);
  if (closing && cents(closing[4]) !== balance) {
    throw new Error('The statement does not add up: its closing balance differs from the last transaction.');
  }

  return rows;
}
