import express, { Request, Response, NextFunction } from 'express';
import FinanceManager from '@/managers/financeManager';
import { bankMappings, asnCategoryMap } from '@/models/bankTransactionModel'
import { csvHeader, parseBankRow, ParsedRow, stripWrappingQuotes } from '@/utils/parseBankRow';
import { parseRaisinStatement } from '@/utils/parseRaisinStatement';
import { PDFParse } from 'pdf-parse';
import multer from 'multer';
import fs from 'fs';
import csvParser from 'csv-parser';
import { classifyWith, trainModel } from '@/machineLearningModels/categoryModel';
import bodyParser from 'body-parser';

const router = express.Router();
const upload = multer({ dest: 'uploads/' }); // Temporary storage for uploaded files

// Raisin's statement is a PDF, not a CSV: it has its own reader, not a column mapping.
const RAISIN = 'RAISIN';

/** Every row of a bank's CSV export, parsed. */
const readCsvRows = (filePath: string, bankType: string) =>
  new Promise<ParsedRow[]>((resolve, reject) => {
    const rows: ParsedRow[] = [];
    fs.createReadStream(filePath)
      .pipe(csvParser({ mapHeaders: csvHeader }))
      .on('data', (data) => {
        const entry = parseBankRow(data, bankType);
        if (entry) rows.push(entry);
      })
      .on('end', () => resolve(rows))
      .on('error', reject);
  });

/** Every transaction on a Raisin PDF statement; throws when it cannot be read reliably. */
const readRaisinRows = async (filePath: string) => {
  const parser = new PDFParse({ data: await fs.promises.readFile(filePath) });
  try {
    return parseRaisinStatement((await parser.getText()).text);
  } finally {
    await parser.destroy();
  }
};

router.post('/upload-transactions', upload.single('file'), async (req: Request, res: Response, next: NextFunction) => {
  const bankType = String(req.query.bankType ?? '');
  const filePath = req.file?.path;

  if (!filePath) {
    return res.status(400).json({ error: 'No file uploaded' });
  }

  const isRaisin = bankType === RAISIN;
  if (!isRaisin && !bankMappings[bankType as keyof typeof bankMappings]) {
    await fs.promises.unlink(filePath).catch(() => undefined);
    return res.status(400).json({ error: 'Invalid bank type' });
  }

  try {
    let entries: any[];
    if (isRaisin) {
      try {
        entries = await readRaisinRows(filePath);
      } catch (readError: any) {
        // A file that is not a readable Raisin statement is the user's to fix,
        // and the reason says how; nothing about the server leaks through it.
        return res.status(400).json({ error: `Could not read this Raisin statement. ${readError?.message ?? ''}`.trim() });
      }
    } else {
      entries = await readCsvRows(filePath, bankType);
    }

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

    // Rows already present are skipped rather than rejected, so overlapping
    // export periods can be imported without thinking about it. The counts
    // tell the user what actually happened.
    res.status(200).json({
      message: 'Entries imported successfully',
      createdIds,
      imported,
      skipped,
      markedInternal: markedInternal.length,
    });
  } catch (error) {
    // The raw error would otherwise reach the browser carrying the failed
    // query and column names; the handler logs it and returns a reference.
    next(error);
  } finally {
    // Async unlink: unlinkSync blocks the event loop, and the upload of a
    // large export is exactly when the server has other requests to serve.
    await fs.promises.unlink(filePath).catch((cleanupError) => {
      console.warn(`Could not remove upload ${filePath}:`, cleanupError);
    });
  }
});

// ---------------------------------------------------------------------------
// Backup and restore
//
// A bank CSV carries transaction columns only, so it cannot round-trip the
// work built on top of an import: internal-transfer flags, confirmed pairs,
// events and their budgets, investment snapshots. The backup is the tables
// themselves, as JSON.
// ---------------------------------------------------------------------------

router.get('/export', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const data = await FinanceManager.exportAll();

    const payload = {
      // Read by the importer: a future schema change can migrate an old backup
      // instead of failing on it or, worse, importing it wrongly.
      version: 1,
      exported_at: new Date().toISOString(),
      ...data,
    };

    const stamp = new Date().toISOString().slice(0, 10);
    // Content-Disposition so the browser saves a named file rather than
    // rendering a wall of JSON in a tab.
    res.setHeader('Content-Disposition', `attachment; filename="finance-backup-${stamp}.json"`);
    res.setHeader('Content-Type', 'application/json');
    res.status(200).send(JSON.stringify(payload, null, 2));
  } catch (error) {
    next(error);
  }
});

router.post('/import', upload.single('file'), async (req: Request, res: Response, next: NextFunction) => {
  const filePath = req.file?.path;

  if (!filePath) {
    return res.status(400).json({ error: 'No file uploaded' });
  }

  // Default to replacing: a restore is meant to reproduce the database the
  // backup came from. Merging is the exception and has to be asked for.
  const replace = req.query.mode !== 'merge';

  try {
    const raw = await fs.promises.readFile(filePath, 'utf8');

    let parsed: any;
    try {
      parsed = JSON.parse(raw);
    } catch {
      return res.status(400).json({ error: 'That file is not valid JSON. Use a backup exported by this app.' });
    }

    if (!parsed || typeof parsed !== 'object' || !Array.isArray(parsed.transactions)) {
      return res.status(400).json({
        error: 'That JSON is not a backup from this app: no transactions array found.',
      });
    }

    if (parsed.version !== undefined && Number(parsed.version) > 1) {
      return res.status(400).json({
        error: `This backup was written by a newer version (v${parsed.version}). Update the app before restoring it.`,
      });
    }

    const counts = await FinanceManager.importAll(parsed, replace);

    res.status(200).json({
      message: 'Backup restored successfully',
      mode: replace ? 'replace' : 'merge',
      ...counts,
    });
  } catch (error) {
    next(error);
  } finally {
    await fs.promises.unlink(filePath).catch((cleanupError) => {
      console.warn(`Could not remove upload ${filePath}:`, cleanupError);
    });
  }
});

router.get('/transactions', async (req: Request, res: Response, next: NextFunction) => {
  const { startDate, endDate, ids, limit, offset } = req.query;
  let idList: number[] = [];

  if (ids) {
    try {
      idList = JSON.parse(ids as string);
    } catch (error) {
      return res.status(400).json({ error: 'Invalid IDs format' });
    }
  }

  // Capped rather than rejected: a caller asking for more than the ceiling gets
  // the ceiling, so a large history cannot be pulled in one response.
  const MAX_LIMIT = 5000;
  const parsedLimit = limit === undefined ? MAX_LIMIT : Number(limit);
  const parsedOffset = offset === undefined ? 0 : Number(offset);

  if (!Number.isFinite(parsedLimit) || parsedLimit < 1) {
    return res.status(400).json({ error: 'limit must be a positive number' });
  }
  if (!Number.isFinite(parsedOffset) || parsedOffset < 0) {
    return res.status(400).json({ error: 'offset must be zero or more' });
  }

  try {
    const transactions = await FinanceManager.getTransactions(
      startDate as string,
      endDate as string,
      idList,
      Math.min(parsedLimit, MAX_LIMIT),
      parsedOffset,
    );
    res.status(200).json(transactions);
  } catch (error) {
    next(error);
  }
});


/**
 * An optional list query parameter (`accounts`, `categories`): a JSON array of
 * strings. Undefined when absent, null when it is not a list of strings.
 */
const parseStringList = (value: unknown): string[] | undefined | null => {
  if (value === undefined) return undefined;
  try {
    const parsed = JSON.parse(value as string);
    return Array.isArray(parsed) && parsed.every((v) => typeof v === 'string') ? parsed : null;
  } catch {
    return null;
  }
};

router.get('/category-sums', async (req: Request, res: Response, next: NextFunction) => {
  const { startDate, endDate } = req.query;
  const accounts = parseStringList(req.query.accounts);
  const categories = parseStringList(req.query.categories);
  if (accounts === null || categories === null) {
    return res.status(400).json({ error: 'accounts and categories must be JSON arrays of strings' });
  }

  try {
    const categorySums = await FinanceManager.getCategorySums(startDate as string, endDate as string, accounts, categories);
    res.status(200).json(categorySums);
  } catch (error) {
    next(error);
  }
});

router.get('/income-expenses-sum', async (req: Request, res: Response, next: NextFunction) => {
  const { startDate, endDate } = req.query;
  const accounts = parseStringList(req.query.accounts);
  const categories = parseStringList(req.query.categories);
  if (accounts === null || categories === null) {
    return res.status(400).json({ error: 'accounts and categories must be JSON arrays of strings' });
  }

  try {
    const categorySums = await FinanceManager.getIncomeExpensesSum(startDate as string, endDate as string, accounts, categories);
    res.status(200).json(categorySums);
  } catch (error) {
    next(error);
  }
});

router.get('/empty-category-transactions', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const categorySums = await FinanceManager.getEmptyCategoryTransactions();
    res.status(200).json(categorySums);
  } catch (error) {
    next(error);
  }
});

router.patch('/update-transaction/:id', async (req: Request, res: Response, next: NextFunction) => {
  const { id } = req.params;
  const updates = req.body;

  try {
    const updatedTransaction = await FinanceManager.updateTransaction(id, updates);
    res.status(200).json(updatedTransaction);
  } catch (error) {
    next(error);
  }
});

// ?asOf=YYYY-MM-DD returns balances as they stood on that date. Without it the
// answer is "right now" - which is what the banner shows, regardless of the
// month the dashboard is filtered to.
router.get('/account-overview', async (req: Request, res: Response, next: NextFunction) => {
  const { asOf } = req.query;

  if (asOf !== undefined && !/^\d{4}-\d{2}-\d{2}$/.test(asOf as string)) {
    return res.status(400).json({ error: 'asOf must be a date in YYYY-MM-DD form' });
  }

  try {
    const overview = await FinanceManager.getAccountOverview(asOf as string | undefined);
    res.status(200).json(overview);
  } catch (error) {
    next(error);
  }
});

// Spending or income per category per month, for the trend chart.
router.get('/reports/category-history', async (req: Request, res: Response, next: NextFunction) => {
  const { startDate, endDate, categories, accounts, includeInternal, side } = req.query;
  const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

  if (!isDate(startDate) || !isDate(endDate)) {
    return res.status(400).json({ error: 'startDate and endDate are required, in YYYY-MM-DD form' });
  }
  if ((startDate as string) > (endDate as string)) {
    return res.status(400).json({ error: 'startDate must not be after endDate' });
  }
  if (side !== undefined && side !== 'expenses' && side !== 'income') {
    return res.status(400).json({ error: 'side must be expenses or income' });
  }

  const parseList = (value: unknown): string[] | undefined => {
    if (value === undefined) return undefined;
    try {
      const parsed = JSON.parse(value as string);
      return Array.isArray(parsed) ? parsed : undefined;
    } catch {
      return undefined;
    }
  };

  try {
    const rows = await FinanceManager.getCategoryHistory(startDate as string, endDate as string, {
      categories: parseList(categories),
      accounts: parseList(accounts),
      includeInternal: includeInternal === 'true',
      side: side as 'expenses' | 'income' | undefined,
    });
    res.status(200).json(rows);
  } catch (error) {
    next(error);
  }
});

// Income and spending per month over a range, for the cash flow chart.
router.get('/reports/cashflow', async (req: Request, res: Response, next: NextFunction) => {
  const { startDate, endDate } = req.query;
  const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

  if (!isDate(startDate) || !isDate(endDate)) {
    return res.status(400).json({ error: 'startDate and endDate are required, in YYYY-MM-DD form' });
  }
  if ((startDate as string) > (endDate as string)) {
    return res.status(400).json({ error: 'startDate must not be after endDate' });
  }

  const accounts = parseStringList(req.query.accounts);
  const categories = parseStringList(req.query.categories);
  if (accounts === null || categories === null) {
    return res.status(400).json({ error: 'accounts and categories must be JSON arrays of strings' });
  }

  try {
    res.status(200).json(await FinanceManager.getCashflowHistory(startDate as string, endDate as string, { accounts, categories }));
  } catch (error) {
    next(error);
  }
});

// Net worth at each month end over a range, for the history chart.
router.get('/net-worth-history', async (req: Request, res: Response, next: NextFunction) => {
  const { startDate, endDate } = req.query;
  const isDate = (v: unknown) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

  if (!isDate(startDate) || !isDate(endDate)) {
    return res.status(400).json({ error: 'startDate and endDate are required, in YYYY-MM-DD form' });
  }
  if ((startDate as string) > (endDate as string)) {
    return res.status(400).json({ error: 'startDate must not be after endDate' });
  }

  const accounts = parseStringList(req.query.accounts);
  if (accounts === null) {
    return res.status(400).json({ error: 'accounts must be a JSON array of account identifiers' });
  }

  try {
    const history = await FinanceManager.getNetWorthHistory(startDate as string, endDate as string, accounts);
    res.status(200).json(history);
  } catch (error) {
    next(error);
  }
});

router.get('/category-list', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const updatedTransaction = await FinanceManager.getCategoryList();
    res.status(200).json(updatedTransaction);
  } catch (error) {
    next(error);
  }
});

router.get('/investment-accounts', async (req: Request, res: Response, next: NextFunction) => {
  try {
    const updatedTransaction = await FinanceManager.getInvestmentAccounts();
    res.status(200).json(updatedTransaction);
  } catch (error) {
    next(error);
  }
});

router.use('/upload-investments', bodyParser.json(), (req, res, next) => {
  if (req.is('application/json') && req.body && Object.keys(req.body).length > 0) {
    next();
  } else {
    res.status(400).json({ error: 'Invalid request: Content-Type must be application/json and body must not be empty' });
  }
});

router.post('/upload-investments', async (req: Request, res: Response, next: NextFunction) => {
  const investments = req.body;

  try {  
    const createdIds = await FinanceManager.addInvestments(investments);
    res.status(200).json({ message: 'Entries imported successfully', createdIds });
  } catch (error) {
    next(error);
  }
});

router.delete('/remove-transaction/:id', async (req: Request, res: Response, next: NextFunction) => {
  const { id } = req.params;

  try {
    await FinanceManager.deleteTransaction(id);
    res.status(200).json({ message: 'Transaction deleted successfully' });
  } catch (error) {
    next(error);
  }
});

// --- Search and bulk edits --------------------------------------------------

const parseJsonArray = (value: unknown): any[] | undefined => {
  if (value === undefined) return undefined;
  try {
    const parsed = JSON.parse(value as string);
    return Array.isArray(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
};

// The one query behind every transaction list: the review screen passes
// uncategorised=true, a category drill-down passes categories, the search screen
// passes whatever was typed.
router.get('/transactions/search', async (req: Request, res: Response, next: NextFunction) => {
  const {
    query, startDate, endDate, categories, accounts, tagIds,
    debitCredit, minAmount, maxAmount, uncategorised, includeInternal, onlyInternal,
    sortBy, sortDir, limit, offset,
  } = req.query;

  const parsedLimit = limit === undefined ? 100 : Number(limit);
  const parsedOffset = offset === undefined ? 0 : Number(offset);

  if (!Number.isFinite(parsedLimit) || parsedLimit < 1) {
    return res.status(400).json({ error: 'limit must be a positive number' });
  }
  if (!Number.isFinite(parsedOffset) || parsedOffset < 0) {
    return res.status(400).json({ error: 'offset must be zero or more' });
  }
  if (debitCredit !== undefined && debitCredit !== 'Debit' && debitCredit !== 'Credit') {
    return res.status(400).json({ error: "debitCredit must be 'Debit' or 'Credit'" });
  }

  try {
    const result = await FinanceManager.searchTransactions({
      query: query as string | undefined,
      startDate: startDate as string | undefined,
      endDate: endDate as string | undefined,
      categories: parseJsonArray(categories),
      accounts: parseJsonArray(accounts),
      tagIds: parseJsonArray(tagIds),
      debitCredit: debitCredit as string | undefined,
      minAmount: minAmount === undefined ? undefined : Number(minAmount),
      maxAmount: maxAmount === undefined ? undefined : Number(maxAmount),
      uncategorised: uncategorised === 'true',
      includeInternal: includeInternal === 'true',
      onlyInternal: onlyInternal === 'true',
      sortBy: sortBy as string | undefined,
      sortDir: sortDir === 'asc' ? 'asc' : 'desc',
      limit: parsedLimit,
      offset: parsedOffset,
    });

    res.status(200).json(result);
  } catch (error) {
    next(error);
  }
});

// Account identifiers actually present in transactions, for the filter list -
// including ones with no entry in the accounts table yet.
router.get('/transactions/accounts', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.status(200).json(await FinanceManager.getTransactionAccounts());
  } catch (error) {
    next(error);
  }
});

// One change applied to a selection: categorising an import row by row is the
// bulk of the work on the review screen.
router.patch('/transactions/bulk', async (req: Request, res: Response, next: NextFunction) => {
  const { ids, updates } = req.body;

  if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => !Number.isInteger(id))) {
    return res.status(400).json({ error: 'ids must be a non-empty array of integers' });
  }
  if (!updates || typeof updates !== 'object') {
    return res.status(400).json({ error: 'updates must be an object' });
  }

  try {
    const updated = await FinanceManager.bulkUpdateTransactions(ids, updates);
    res.status(200).json({ updated });
  } catch (error: any) {
    if (error?.message === 'No updatable columns supplied') {
      return res.status(400).json({ error: error.message });
    }
    // 23503 = foreign_key_violation, an unknown category
    if (error?.code === '23503') {
      return res.status(400).json({ error: 'Unknown category' });
    }
    next(error);
  }
});

// Deletes for good; tags and transfer pairs go with the rows.
router.post('/transactions/bulk-delete', async (req: Request, res: Response, next: NextFunction) => {
  const { ids } = req.body;

  if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => !Number.isInteger(id))) {
    return res.status(400).json({ error: 'ids must be a non-empty array of integers' });
  }

  try {
    const deleted = await FinanceManager.deleteTransactions(ids);
    res.status(200).json({ deleted: deleted.length });
  } catch (error) {
    next(error);
  }
});

router.post('/transactions/bulk-tag', async (req: Request, res: Response, next: NextFunction) => {
  const { ids, tagId, mode } = req.body;

  if (!Array.isArray(ids) || ids.length === 0 || ids.some((id) => !Number.isInteger(id))) {
    return res.status(400).json({ error: 'ids must be a non-empty array of integers' });
  }
  if (!Number.isInteger(tagId)) {
    return res.status(400).json({ error: 'tagId must be an integer' });
  }
  if (mode !== 'add' && mode !== 'remove') {
    return res.status(400).json({ error: "mode must be 'add' or 'remove'" });
  }

  try {
    const affected = await FinanceManager.bulkSetTag(ids, tagId, mode);
    res.status(200).json({ affected });
  } catch (error: any) {
    if (error?.code === '23503') {
      return res.status(400).json({ error: 'Unknown transaction or tag id' });
    }
    next(error);
  }
});

// --- Categories -------------------------------------------------------------

const CATEGORY_TYPES = ['Vast', 'Variabel'];
const INCOME_OUTCOME = ['Inkomsten', 'Uitgaven'];

router.get('/categories', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.status(200).json(await FinanceManager.getCategories());
  } catch (error) {
    next(error);
  }
});

const validateCategory = (body: any, requireName: boolean): string | null => {
  if (requireName && (!body.category_name || typeof body.category_name !== 'string' || !body.category_name.trim())) {
    return 'category_name is required';
  }
  if (body.category_type !== undefined && !CATEGORY_TYPES.includes(body.category_type)) {
    return `category_type must be one of: ${CATEGORY_TYPES.join(', ')}`;
  }
  if (body.income_outcome !== undefined && !INCOME_OUTCOME.includes(body.income_outcome)) {
    return `income_outcome must be one of: ${INCOME_OUTCOME.join(', ')}`;
  }
  // The colour is rendered straight into the breakdown chart.
  if (body.color !== undefined && body.color !== null && !/^#[0-9a-fA-F]{6}$/.test(body.color)) {
    return 'color must be a hex value like #8cc2b3';
  }
  return null;
};

router.post('/categories', async (req: Request, res: Response, next: NextFunction) => {
  const invalid = validateCategory(req.body, true);
  if (invalid) return res.status(400).json({ error: invalid });

  try {
    const category = await FinanceManager.createCategory({
      ...req.body,
      category_name: req.body.category_name.trim(),
    });
    res.status(201).json(category);
  } catch (error: any) {
    // 23505 = unique_violation on category_name
    if (error?.code === '23505') {
      return res.status(409).json({ error: 'A category with that name already exists' });
    }
    next(error);
  }
});

router.patch('/categories/:id', async (req: Request, res: Response, next: NextFunction) => {
  const { id } = req.params;
  const invalid = validateCategory(req.body, false);
  if (invalid) return res.status(400).json({ error: invalid });

  try {
    const category = await FinanceManager.updateCategory(id, req.body);
    if (!category) return res.status(404).json({ error: 'Category not found' });
    res.status(200).json(category);
  } catch (error: any) {
    if (error?.code === '23505') {
      return res.status(409).json({ error: 'A category with that name already exists' });
    }
    next(error);
  }
});

router.delete('/categories/:id', async (req: Request, res: Response, next: NextFunction) => {
  const { id } = req.params;

  try {
    const { deleted, blockedBy } = await FinanceManager.deleteCategory(id);

    if (blockedBy) {
      return res.status(409).json({
        error: `${blockedBy} transaction(s) still use this category. Move them to another one first.`,
      });
    }
    if (!deleted) return res.status(404).json({ error: 'Category not found' });

    res.status(200).json({ message: 'Category deleted' });
  } catch (error) {
    next(error);
  }
});

// --- Accounts ---------------------------------------------------------------

router.get('/accounts', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.status(200).json(await FinanceManager.getAccounts());
  } catch (error) {
    next(error);
  }
});

// Account identifiers seen in transactions but absent from the accounts table.
// Their rows import fine, but without an entry they have no name, no opening
// balance, and cannot take part in transfer detection.
router.get('/accounts/unknown', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    res.status(200).json(await FinanceManager.getUnknownAccounts());
  } catch (error) {
    next(error);
  }
});

const ACCOUNT_TYPES = ['Checking Account', 'Savings Account', 'Investments'];

const isStringList = (value: unknown) =>
  Array.isArray(value) && value.every((item) => typeof item === 'string');

// Both the unique index on details and the alias check end up here: a number
// can belong to one account only.
const isIdentifierTaken = (error: any) => error?.code === '23505' || error?.code === 'IDENTIFIER_TAKEN';
const identifierTakenMessage = (error: any) =>
  error?.code === 'IDENTIFIER_TAKEN' ? error.message : 'An account with that identifier already exists';

router.post('/accounts', async (req: Request, res: Response, next: NextFunction) => {
  const { account_type, account_name, details, balance_when_created, aliases } = req.body;

  if (!ACCOUNT_TYPES.includes(account_type)) {
    return res.status(400).json({ error: `account_type must be one of: ${ACCOUNT_TYPES.join(', ')}` });
  }
  if (!account_name || typeof account_name !== 'string' || !account_name.trim()) {
    return res.status(400).json({ error: 'account_name is required' });
  }
  if (!details || typeof details !== 'string' || !details.trim()) {
    return res.status(400).json({ error: 'details (the IBAN or account identifier) is required' });
  }
  if (balance_when_created !== undefined && balance_when_created !== null && Number.isNaN(Number(balance_when_created))) {
    return res.status(400).json({ error: 'balance_when_created must be a number' });
  }
  if (aliases !== undefined && !isStringList(aliases)) {
    return res.status(400).json({ error: 'aliases must be a list of identifiers' });
  }

  try {
    const account = await FinanceManager.createAccount({
      account_type,
      account_name: account_name.trim(),
      details: details.trim(),
      balance_when_created: balance_when_created === undefined || balance_when_created === null
        ? 0
        : Number(balance_when_created),
      aliases,
    });
    res.status(201).json(account);
  } catch (error: any) {
    if (isIdentifierTaken(error)) {
      return res.status(409).json({ error: identifierTakenMessage(error) });
    }
    next(error);
  }
});

router.patch('/accounts/:id', async (req: Request, res: Response, next: NextFunction) => {
  const { id } = req.params;

  if (req.body.account_type !== undefined && !ACCOUNT_TYPES.includes(req.body.account_type)) {
    return res.status(400).json({ error: `account_type must be one of: ${ACCOUNT_TYPES.join(', ')}` });
  }
  if (req.body.aliases !== undefined && !isStringList(req.body.aliases)) {
    return res.status(400).json({ error: 'aliases must be a list of identifiers' });
  }
  if (req.body.details !== undefined && (typeof req.body.details !== 'string' || !req.body.details.trim())) {
    return res.status(400).json({ error: 'details (the IBAN or account identifier) cannot be empty' });
  }

  try {
    const account = await FinanceManager.updateAccount(id, req.body);
    if (!account) return res.status(404).json({ error: 'Account not found' });
    res.status(200).json(account);
  } catch (error: any) {
    if (isIdentifierTaken(error)) {
      return res.status(409).json({ error: identifierTakenMessage(error) });
    }
    next(error);
  }
});

router.delete('/accounts/:id', async (req: Request, res: Response, next: NextFunction) => {
  const { id } = req.params;

  try {
    const { deleted, blockedBy } = await FinanceManager.deleteAccount(id);

    if (blockedBy) {
      return res.status(409).json({
        error: `This account still has ${blockedBy} transaction(s) or investment(s). Reassign or remove those first.`,
      });
    }
    if (!deleted) return res.status(404).json({ error: 'Account not found' });

    res.status(200).json({ message: 'Account deleted' });
  } catch (error) {
    next(error);
  }
});

// --- Internal transfers -----------------------------------------------------

// Candidate pairs for review. ?ids=[..] narrows it to a fresh import, so the
// review screen proposes pairs for the rows just added instead of the whole
// history.
router.get('/transfer-candidates', async (req: Request, res: Response, next: NextFunction) => {
  const { ids, windowDays } = req.query;
  let idList: number[] = [];

  if (ids) {
    try {
      idList = JSON.parse(ids as string);
    } catch (error) {
      return res.status(400).json({ error: 'Invalid IDs format' });
    }
  }

  const days = windowDays ? Number(windowDays) : 3;
  if (!Number.isFinite(days) || days < 0 || days > 31) {
    return res.status(400).json({ error: 'windowDays must be between 0 and 31' });
  }

  try {
    const candidates = await FinanceManager.getTransferCandidates(idList, days);
    res.status(200).json(candidates);
  } catch (error) {
    next(error);
  }
});

// Transactions marked internal on their counterparty alone, with no counterpart
// stored. Shown after an import so the automatic marking is visible.
// The counterparty scan over every transaction, run by hand from the
// transfers page.
router.post('/transfers/rescan', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const marked = await FinanceManager.rescanCounterparties();
    res.status(200).json({ marked: marked.length });
  } catch (error) {
    next(error);
  }
});

router.get('/transfers/one-sided', async (req: Request, res: Response, next: NextFunction) => {
  const { ids } = req.query;
  let idList: number[] = [];

  if (ids) {
    try {
      idList = JSON.parse(ids as string);
    } catch (error) {
      return res.status(400).json({ error: 'Invalid IDs format' });
    }
  }

  try {
    res.status(200).json(await FinanceManager.getOneSidedTransfers(idList));
  } catch (error) {
    next(error);
  }
});

// Mark transactions as transfers between own accounts by hand, or take the
// mark off. Body: { ids: number[], internal: boolean }.
router.put('/transactions/internal', async (req: Request, res: Response, next: NextFunction) => {
  const { ids, internal } = req.body ?? {};

  if (!Array.isArray(ids) || ids.length === 0 || !ids.every((id) => Number.isInteger(id))) {
    return res.status(400).json({ error: 'ids must be a non-empty array of transaction ids' });
  }
  if (typeof internal !== 'boolean') {
    return res.status(400).json({ error: 'internal must be true or false' });
  }

  try {
    const changed = new Set<number>();
    for (const id of ids) {
      for (const affected of await FinanceManager.setInternal(id, internal)) changed.add(affected);
    }
    res.status(200).json({ updated: changed.size });
  } catch (error) {
    next(error);
  }
});

// Revert the automatic marking: the row counts as ordinary spending again.
router.post('/transfers/unmark/:id', async (req: Request, res: Response, next: NextFunction) => {
  const { id } = req.params;

  try {
    const row = await FinanceManager.unmarkInternal(id);
    if (!row) {
      return res.status(409).json({
        error: 'This transaction is part of a confirmed transfer. Unlink that first.',
      });
    }
    res.status(200).json(row);
  } catch (error) {
    next(error);
  }
});

router.get('/transfers', async (_req: Request, res: Response, next: NextFunction) => {
  try {
    const transfers = await FinanceManager.getTransfers();
    res.status(200).json(transfers);
  } catch (error) {
    next(error);
  }
});

// Confirm a suggested pair: both rows drop out of the income/expense summaries
// and are categorised as a transfer, which also clears them off the review list.
router.post('/transfers', async (req: Request, res: Response, next: NextFunction) => {
  const { fromTransactionId, toTransactionId, matchBasis } = req.body;

  if (!Number.isInteger(fromTransactionId) || !Number.isInteger(toTransactionId)) {
    return res.status(400).json({ error: 'fromTransactionId and toTransactionId must be integers' });
  }
  if (fromTransactionId === toTransactionId) {
    return res.status(400).json({ error: 'A transfer needs two different transactions' });
  }
  if (matchBasis !== 'iban' && matchBasis !== 'amount') {
    return res.status(400).json({ error: "matchBasis must be 'iban' or 'amount'" });
  }

  try {
    const transfer = await FinanceManager.confirmTransfer(fromTransactionId, toTransactionId, matchBasis);
    if (!transfer) {
      return res.status(409).json({ error: 'One of these transactions is already part of a transfer' });
    }
    res.status(201).json(transfer);
  } catch (error) {
    next(error);
  }
});

// Reject a suggestion, so it is not proposed again after the next import.
router.post('/transfers/reject', async (req: Request, res: Response, next: NextFunction) => {
  const { fromTransactionId, toTransactionId } = req.body;

  if (!Number.isInteger(fromTransactionId) || !Number.isInteger(toTransactionId)) {
    return res.status(400).json({ error: 'fromTransactionId and toTransactionId must be integers' });
  }

  try {
    await FinanceManager.rejectTransfer(fromTransactionId, toTransactionId);
    res.status(200).json({ message: 'Suggestion dismissed' });
  } catch (error) {
    next(error);
  }
});

router.delete('/transfers/:id', async (req: Request, res: Response, next: NextFunction) => {
  const { id } = req.params;

  try {
    const removed = await FinanceManager.unlinkTransfer(id);
    if (!removed) return res.status(404).json({ error: 'Transfer not found' });
    res.status(200).json({ message: 'Transfer unlinked' });
  } catch (error) {
    next(error);
  }
});

// --- Tags -------------------------------------------------------------------

router.get('/tags', async (req: Request, res: Response, next: NextFunction) => {
  // ?includeClosed=false hides finished events from pickers.
  const includeClosed = req.query.includeClosed !== 'false';

  try {
    const tags = await FinanceManager.getTags(includeClosed);
    res.status(200).json(tags);
  } catch (error) {
    next(error);
  }
});

router.post('/tags', async (req: Request, res: Response, next: NextFunction) => {
  const { tag_name, color, budget, notes } = req.body;

  if (!tag_name || typeof tag_name !== 'string' || !tag_name.trim()) {
    return res.status(400).json({ error: 'tag_name is required' });
  }

  try {
    const tag = await FinanceManager.createTag({ tag_name: tag_name.trim(), color, budget, notes });
    res.status(201).json(tag);
  } catch (error: any) {
    // 23505 = unique_violation on tag_name
    if (error?.code === '23505') {
      return res.status(409).json({ error: 'A tag with that name already exists' });
    }
    next(error);
  }
});

router.patch('/tags/:id', async (req: Request, res: Response, next: NextFunction) => {
  const { id } = req.params;

  try {
    const tag = await FinanceManager.updateTag(id, req.body);
    if (!tag) return res.status(404).json({ error: 'Tag not found' });
    res.status(200).json(tag);
  } catch (error: any) {
    if (error?.code === '23505') {
      return res.status(409).json({ error: 'A tag with that name already exists' });
    }
    next(error);
  }
});

router.delete('/tags/:id', async (req: Request, res: Response, next: NextFunction) => {
  const { id } = req.params;

  try {
    const tag = await FinanceManager.deleteTag(id);
    if (!tag) return res.status(404).json({ error: 'Tag not found' });
    res.status(200).json({ message: 'Tag deleted successfully' });
  } catch (error) {
    next(error);
  }
});

router.get('/tags/:id/summary', async (req: Request, res: Response, next: NextFunction) => {
  const { id } = req.params;

  try {
    const summary = await FinanceManager.getTagSummary(id);
    if (!summary) return res.status(404).json({ error: 'Tag not found' });
    res.status(200).json(summary);
  } catch (error) {
    next(error);
  }
});

router.get('/transactions/:id/tags', async (req: Request, res: Response, next: NextFunction) => {
  const { id } = req.params;

  try {
    const tags = await FinanceManager.getTagsForTransaction(id);
    res.status(200).json(tags);
  } catch (error) {
    next(error);
  }
});

// Replaces the transaction's tags with the supplied set.
router.put('/transactions/:id/tags', async (req: Request, res: Response, next: NextFunction) => {
  const { id } = req.params;
  const { tagIds } = req.body;

  if (!Array.isArray(tagIds) || tagIds.some((t) => !Number.isInteger(t))) {
    return res.status(400).json({ error: 'tagIds must be an array of integers' });
  }

  try {
    const tags = await FinanceManager.setTransactionTags(id, tagIds);
    res.status(200).json(tags);
  } catch (error: any) {
    // 23503 = foreign_key_violation (unknown transaction or tag)
    if (error?.code === '23503') {
      return res.status(400).json({ error: 'Unknown transaction or tag id' });
    }
    next(error);
  }
});


export default router;
