import { describe, expect, it } from 'vitest';
import { isIOS } from '@/utils/platform';

const IPHONE =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1';
const MAC =
  'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15';
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

describe('isIOS', () => {
  it('recognises an iPhone', () => {
    expect(isIOS(IPHONE)).toBe(true);
  });

  it('recognises an iPad that reports itself as a Mac', () => {
    expect(isIOS(MAC, 5)).toBe(true);
  });

  it('leaves a desktop Mac alone', () => {
    expect(isIOS(MAC, 0)).toBe(false);
  });

  it('leaves Android alone', () => {
    expect(isIOS(ANDROID, 5)).toBe(false);
  });
});
