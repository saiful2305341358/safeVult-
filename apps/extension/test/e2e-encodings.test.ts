// The canary scan (e2e/canary.spec.ts) is only as good as its encodings: check they find a value
// embedded at any byte offset inside larger Base64/hex text.
import { describe, expect, it } from 'vitest';
import { encodings } from '../e2e/canary-encodings.js';

describe('canary encodings', () => {
  const value = 'CanaryP@ss-9f3k';
  it.each([0, 1, 2, 3, 4, 5])('finds the value inside Base64 with %i prefix bytes', (n) => {
    const blob = Buffer.concat([Buffer.alloc(n, 7), Buffer.from(value), Buffer.alloc(5, 9)]);
    const b64 = blob.toString('base64');
    expect(encodings(value).some((e) => b64.includes(e))).toBe(true);
  });

  it('finds hex and plain forms', () => {
    const hex = Buffer.concat([Buffer.from('xx'), Buffer.from(value)]).toString('hex');
    expect(encodings(value).some((e) => hex.includes(e))).toBe(true);
    expect(encodings(value)).toContain(value);
  });

  it('does not match unrelated text', () => {
    const other = Buffer.from('some other secret value').toString('base64');
    expect(encodings(value).some((e) => other.includes(e))).toBe(false);
  });
});
