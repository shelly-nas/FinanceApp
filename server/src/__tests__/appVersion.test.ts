import { test } from 'node:test';
import assert from 'node:assert/strict';
import { appVersion } from '@/utils/appVersion';

test('appVersion reports the release, shortens a commit and falls back to package.json', () => {
  assert.equal(appVersion('2.9.1', '2.9.0'), '2.9.1');
  assert.equal(appVersion('2.9.0+abc1234', '2.9.0'), '2.9.0+abc1234');
  assert.equal(appVersion('f1c5b4e0123456789abcdef0123456789abcdef0', '2.9.0'), 'f1c5b4e');
  assert.equal(appVersion(undefined, '2.9.0'), '2.9.0');
  assert.equal(appVersion('  ', '2.9.0'), '2.9.0');
});
