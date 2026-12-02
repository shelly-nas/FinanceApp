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

/** How often to look for a new build while the app stays open in view. */
const CHECK_INTERVAL_MS = 15 * 60 * 1000;

/**
 * Calls `onNewBuild` once a newer build than the running one is deployed.
 *
 * Opened from the home screen, a phone keeps the web app suspended in memory
 * and resumes it as it was - it never asks for index.html again, so a deploy
 * goes unnoticed until the system happens to close the app. This checks when
 * the app comes back to the foreground and every quarter of an hour while it
 * is in view. It only reports: reloading is the user's choice, so nothing
 * half-typed is thrown away. Returns a function that stops watching.
 *
 * A service worker would do this the standard way, but browsers only allow
 * one on https, and the apps are served over http.
 */
export const watchForNewBuild = (onNewBuild: () => void): (() => void) => {
  const running = entryScript(document.documentElement.outerHTML);
  if (!running) return () => undefined;

  let reported = false;
  const check = async () => {
    if (reported || document.visibilityState !== 'visible') return;
    try {
      const response = await fetch('/', { cache: 'no-store' });
      if (response.ok && isNewBuild(running, await response.text())) {
        reported = true;
        onNewBuild();
      }
    } catch {
      // Offline or the server restarting: try again on the next check.
    }
  };

  document.addEventListener('visibilitychange', check);
  const timer = window.setInterval(check, CHECK_INTERVAL_MS);
  return () => {
    document.removeEventListener('visibilitychange', check);
    window.clearInterval(timer);
  };
};

/**
 * The hard refresh a home-screen app has no gesture for: empties the
 * browser's script caches and loads the page again. A sign-in is untouched -
 * it lives in cookies and localStorage, which this leaves alone.
 */
export const reloadApp = async () => {
  try {
    if ('caches' in window) {
      for (const key of await caches.keys()) await caches.delete(key);
    }
  } finally {
    window.location.reload();
  }
};
