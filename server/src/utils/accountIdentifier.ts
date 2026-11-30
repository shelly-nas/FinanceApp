/**
 * An account identifier in the form aliases are compared in: no spaces, upper
 * case. `NL91 ABNA 0417 1643 00` and `nl91abna0417164300` are the same IBAN.
 */
export const normaliseIdentifier = (value: string) => value.replace(/\s+/g, '').toUpperCase();

/**
 * The aliases to store for an account: normalised, without blanks or
 * duplicates, and without the account's own identifier - that one is already
 * what the aliases are replaced by.
 */
export const normaliseAliases = (aliases: unknown[], details: string): string[] => {
  const own = normaliseIdentifier(details);
  const seen = new Set<string>();
  for (const alias of aliases) {
    if (typeof alias !== 'string') continue;
    const value = normaliseIdentifier(alias);
    if (value && value !== own) seen.add(value);
  }
  return Array.from(seen);
};

/**
 * Replaces an alias by the identifier of the account it belongs to. Built from
 * the accounts table once per import; anything that is not an alias is
 * returned as it came.
 */
export const aliasResolver = (accounts: { details: string; aliases: string[] | null }[]) => {
  const owner = new Map<string, string>();
  for (const account of accounts) {
    for (const alias of account.aliases ?? []) owner.set(alias, account.details);
  }
  return <T extends string | null>(identifier: T): T | string =>
    identifier ? owner.get(normaliseIdentifier(identifier)) ?? identifier : identifier;
};
