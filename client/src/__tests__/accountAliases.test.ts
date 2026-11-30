import { test, describe, assert } from 'vitest';
import { cleanAliases, makePrimary } from '@/utils/accountAliases';

describe('makePrimary', () => {
  test('swaps the shown number with the chosen alias', () => {
    assert.deepEqual(makePrimary('DEGIRO', ['NL00FLTX0000000001', 'OTHER'], 'NL00FLTX0000000001'), {
      details: 'NL00FLTX0000000001',
      aliases: ['DEGIRO', 'OTHER'],
    });
  });
});

describe('cleanAliases', () => {
  test('normalises, removes duplicates and the shown number itself', () => {
    assert.deepEqual(
      cleanAliases(['oma_122', 'OMA_122', ' ', 'de63 5033'], 'DE635033'),
      ['OMA_122'],
    );
  });
});
