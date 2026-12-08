import FinanceManager from '@/managers/financeManager';
import { asnCategoryMap } from '@/models/bankTransactionModel';
import { ParsedRow, stripWrappingQuotes } from '@/utils/parseBankRow';
import { classifyWith, trainModel } from '@/machineLearningModels/categoryModel';

export interface TransactionImportResult {
  createdIds: number[];
  imported: number;
  skipped: number;
  markedInternal: number;
}

/**
 * Categorise and store a batch of parsed transactions, whatever delivered them:
 * a CSV upload today, a bank connection later. Both must classify, skip
 * duplicates and recognise transfers the same way, or a synced row and an
 * uploaded copy of it would disagree.
 */
export async function importTransactions(rows: ParsedRow[]): Promise<TransactionImportResult> {
  const entries: any[] = rows.map((row) => ({ ...row }));

  // Train the classifier once for the whole batch - training reads every
  // stored transaction, so doing it per row is quadratic on large imports.
  // With no prior transactions this returns null, and classification
  // falls back to the merchant rules and the bank's own category.
  let classifier: Awaited<ReturnType<typeof trainModel>> | null = null;
  try {
    classifier = await trainModel();
  } catch (trainingError) {
    console.warn('Category prediction skipped, model could not be trained:', trainingError);
  }

  // Runs even without a trained classifier: the merchant rules and the
  // bank's own category still categorise a first import, which is when
  // there is nothing to learn from.
  for (const entry of entries) {
    // The bank's own category maps onto our taxonomy; it never reaches
    // the database itself, only the classifier.
    const bankHint = entry.bankCategory
      ? asnCategoryMap[stripWrappingQuotes(entry.bankCategory)] ?? null
      : null;
    delete entry.bankCategory;

    if (entry['name_description']) {
      const predictedCategory = await classifyWith(
        classifier,
        entry['name_description'],
        entry['account'],
        entry['notifications'],
        bankHint,
      );
      if (predictedCategory) {
        entry['category'] = predictedCategory;
      }
    }
  }

  const { createdIds, imported, skipped } = await FinanceManager.addTransactions(entries);

  // A row whose counterparty is one of the user's own accounts is an
  // internal transfer on its own evidence, with no counterpart needed -
  // which is the only way a deposit into an investment account can be
  // recognised, since those ship no export of their own.
  const markedInternal = await FinanceManager.markCounterpartyTransfers(createdIds);

  return { createdIds, imported, skipped, markedInternal: markedInternal.length };
}
