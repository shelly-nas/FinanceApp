import { test, describe, assert } from 'vitest';
import { entryScript, isNewBuild } from '@/utils/newBuild';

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
