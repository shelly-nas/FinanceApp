import { test, describe, assert, vi, afterEach } from 'vitest';
import { entryScript, isNewBuild, watchForNewBuild } from '@/utils/newBuild';

const page = (script: string) =>
  `<!doctype html><html><head><link rel="icon" href="/favicon.ico">` +
  `<script type="module" crossorigin src="${script}"></script></head><body><div id="root"></div></body></html>`;

describe('entryScript', () => {
  test('finds the hashed entry script of a build', () => {
    assert.equal(entryScript(page('/assets/index-B3x9.js')), '/assets/index-B3x9.js');
  });

  test('reads an absolute src as its path', () => {
    assert.equal(entryScript(page('https://finance.shelly-nas.nl/assets/index-B3x9.js')), '/assets/index-B3x9.js');
  });

  test('ignores scripts that are not the module entry', () => {
    assert.equal(entryScript('<script src="/legacy.js"></script>'), null);
  });
});

describe('isNewBuild', () => {
  test('is true once the deployed index.html loads another build', () => {
    assert.isTrue(isNewBuild('/assets/index-old1.js', page('/assets/index-new2.js')));
  });

  test('is false for the build already running', () => {
    assert.isFalse(isNewBuild('/assets/index-old1.js', page('/assets/index-old1.js')));
  });

  test('is false when the fresh page has no entry script, e.g. an error page', () => {
    assert.isFalse(isNewBuild('/assets/index-old1.js', '<html><body>502 Bad Gateway</body></html>'));
  });
});

describe('watchForNewBuild', () => {
  // A phone resumes a home-screen app instead of reloading it; the check runs
  // when it comes back into view.
  const setup = (fresh: string) => {
    const listeners: Record<string, () => Promise<void>> = {};
    vi.stubGlobal('document', {
      visibilityState: 'visible',
      documentElement: { outerHTML: page('/assets/index-old1.js') },
      addEventListener: (type: string, fn: () => Promise<void>) => { listeners[type] = fn; },
      removeEventListener: (type: string) => { delete listeners[type]; },
    });
    vi.stubGlobal('window', { setInterval: () => 1, clearInterval: () => undefined });
    vi.stubGlobal('fetch', async () => ({ ok: true, text: async () => fresh }));
    return () => listeners.visibilitychange?.();
  };

  afterEach(() => vi.unstubAllGlobals());

  test('reports a newer build once the app comes back into view', async () => {
    const resume = setup(page('/assets/index-new2.js'));
    const onNewBuild = vi.fn();
    watchForNewBuild(onNewBuild);

    await resume();
    await resume();
    assert.equal(onNewBuild.mock.calls.length, 1, 'reported once, not on every resume');
  });

  test('stays quiet while the running build is the latest', async () => {
    const resume = setup(page('/assets/index-old1.js'));
    const onNewBuild = vi.fn();
    watchForNewBuild(onNewBuild);

    await resume();
    assert.equal(onNewBuild.mock.calls.length, 0);
  });
});
