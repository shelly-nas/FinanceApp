/** The form the server stores an alias in: no spaces, upper case. */
export const normaliseAlias = (value: string) => value.replace(/\s+/g, '').toUpperCase();

/**
 * Makes an alias the account's shown number. The old number becomes an alias,
 * so imports that use it still land on this account.
 */
export const makePrimary = (details: string, aliases: string[], alias: string) => ({
  details: alias,
  aliases: [details, ...aliases.filter((a) => a !== alias)],
});

/** Aliases as typed into the chips input: normalised, once, without the shown number. */
export const cleanAliases = (aliases: string[], details: string) => {
  const own = normaliseAlias(details);
  return Array.from(new Set(aliases.map(normaliseAlias))).filter((a) => a && a !== own);
};
