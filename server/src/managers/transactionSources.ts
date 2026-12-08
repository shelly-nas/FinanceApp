import { ParsedRow } from '@/utils/parseBankRow';
import { importTransactions, TransactionImportResult } from '@/managers/importTransactions';

/**
 * Something that delivers bank transactions without a CSV upload - a bank
 * connection through a PSD2 aggregator, once one is chosen.
 *
 * A source only fetches and normalises. Categorising, skipping duplicates and
 * recognising transfers stay in importTransactions, so a synced row and an
 * uploaded export of the same period end up as the same stored transaction.
 */
export interface TransactionSource {
  /** The identifier in the sync URL, e.g. `enable-banking`. */
  readonly name: string;
  /**
   * Booked transactions from `since` onwards, in the shape parseBankRow
   * produces. Overlap with an earlier fetch is fine: rows already stored are
   * skipped on import.
   */
  fetchTransactions(since: Date): Promise<ParsedRow[]>;
}

const sources = new Map<string, TransactionSource>();

export function registerTransactionSource(source: TransactionSource): void {
  sources.set(source.name, source);
}

export function unregisterTransactionSource(name: string): void {
  sources.delete(name);
}

export function getTransactionSource(name: string): TransactionSource | undefined {
  return sources.get(name);
}

/** PSD2 lets an aggregator read 90 days back without asking the user again. */
export const DEFAULT_SYNC_DAYS = 90;

export function defaultSyncSince(now: Date = new Date()): Date {
  const since = new Date(now);
  since.setDate(since.getDate() - DEFAULT_SYNC_DAYS);
  return since;
}

export async function syncTransactions(source: TransactionSource, since: Date): Promise<TransactionImportResult> {
  return importTransactions(await source.fetchTransactions(since));
}
