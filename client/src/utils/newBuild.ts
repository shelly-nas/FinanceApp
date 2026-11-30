/** The entry script an index.html loads; Vite gives it a new hashed name per build. */
export const entryScript = (html: string): string | null => {
  for (const tag of html.match(/<script\b[^>]*>/gi) ?? []) {
    if (!/\btype=["']module["']/i.test(tag)) continue;
    const src = /\bsrc=["']([^"']+)["']/i.exec(tag)?.[1];
    if (src) return new URL(src, 'http://x').pathname;
  }
  return null;
};

/** True when the freshly fetched index.html loads another build than the one running. */
export const isNewBuild = (runningScript: string | null, freshHtml: string) => {
  const fresh = entryScript(freshHtml);
  return Boolean(runningScript && fresh && fresh !== runningScript);
};

/**
 * Reload when the app comes back to the foreground and a newer build has been
 * deployed meanwhile.
 *
 * Opened from the home screen, a phone keeps the web app suspended in memory
 * and resumes it as it was - it never asks for index.html again, so a deploy
 * goes unnoticed until the system happens to close the app. Checking on
 * resume catches it. Reloading loses nothing: everything lives on the server.
 */
export const reloadOnNewBuild = () => {
  const running = entryScript(document.documentElement.outerHTML);
  if (!running) return;

  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState !== 'visible') return;
    try {
      const response = await fetch('/', { cache: 'no-store' });
      if (response.ok && isNewBuild(running, await response.text())) window.location.reload();
    } catch {
      // Offline or the server restarting: try again on the next resume.
    }
  });
};
