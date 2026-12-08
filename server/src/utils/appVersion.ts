/**
 * The release that runs, for /api/health and the version in the menu. A deploy
 * passes the release (1.2.3) as APP_VERSION, or before the first release the
 * commit, shortened here to 7 characters; locally it is package.json's version.
 */
export function appVersion(value: string | undefined, fallback: string): string {
  const version = value?.trim();
  if (!version) return fallback;
  return /^[0-9a-f]{40}$/i.test(version) ? version.slice(0, 7) : version;
}
