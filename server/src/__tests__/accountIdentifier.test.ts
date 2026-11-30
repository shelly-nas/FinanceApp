import { test, describe } from 'node:test';
import assert from 'node:assert/strict';
import { aliasResolver, normaliseAliases, normaliseIdentifier } from '@/utils/accountIdentifier';

// One account, several numbers: Raisin names a savings account by an internal
// id, the bank paying into it by its IBAN. Unless both resolve to the same
// account, the payment is never recognised as a transfer.

describe('account identifiers', () => {
  test('compares identifiers without spaces and case', () => {
    assert.equal(normaliseIdentifier(' de63 5033 0200 8287 1834 54 '), 'DE63503302008287183454');
  });

  test('stores aliases normalised, once, and without the account\'s own identifier', () => {
    assert.deepEqual(
      normaliseAliases(['oma_122', 'OMA_122', '', 'DE63 5033', 'NL01TEST', 42], 'NL01TEST'),
      ['OMA_122', 'DE635033'],
    );
  });

  test('replaces an alias by its account\'s identifier', () => {
    const resolve = aliasResolver([
      { details: 'DE63503302008287183454', aliases: ['OMA_122_056_925_712'] },
      { details: 'NL00FLTX0000000001', aliases: ['DEGIRO'] },
    ]);
    assert.equal(resolve('OMA_122_056_925_712'), 'DE63503302008287183454');
    assert.equal(resolve('degiro'), 'NL00FLTX0000000001');
  });

  test('leaves anything that is not an alias as it is', () => {
    const resolve = aliasResolver([{ details: 'DE63503302008287183454', aliases: ['OMA_122'] }]);
    assert.equal(resolve('NL02ASNB0123456789'), 'NL02ASNB0123456789');
    assert.equal(resolve(null), null);
  });
});
