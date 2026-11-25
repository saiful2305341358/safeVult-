// Plan step 1.4: email codes (TRD §8.4, Schema §5.1).
import * as nodeCrypto from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CODE_PATTERN, generateCode, hmacCode, verifyCode } from '../src/lib/codes.js';

// Wrap randomInt and timingSafeEqual so tests can pin draws and observe the comparison API.
vi.mock('node:crypto', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:crypto')>();
  return {
    ...actual,
    randomInt: vi.fn(actual.randomInt),
    timingSafeEqual: vi.fn(actual.timingSafeEqual),
  };
});

const randomInt = vi.mocked(nodeCrypto.randomInt) as unknown as ReturnType<
  typeof vi.fn<(min: number, max: number) => number>
>;
const timingSafeEqual = vi.mocked(nodeCrypto.timingSafeEqual);

const PEPPER = '0123456789abcdef'.repeat(4);
const USER = '11111111-1111-4111-8111-111111111111';
const OTHER_USER = '22222222-2222-4222-8222-222222222222';
/** HMAC-SHA256(hex-decoded PEPPER, "verify_email:USER:004217"), computed with Python's hmac. */
const VECTOR = 'b4266bcdd179c212dde6f06986753f26e4f0590dd036c99f062c1a08213860e7';

afterEach(() => {
  randomInt.mockClear();
  timingSafeEqual.mockClear();
});

describe('generateCode', () => {
  it('draws uniformly from [0, 1,000,000) with crypto.randomInt', () => {
    generateCode();
    expect(randomInt).toHaveBeenCalledWith(0, 1_000_000);
  });

  it.each([
    [0, '000000'],
    [42, '000042'],
    [4217, '004217'],
    [999_999, '999999'],
  ])('pads %i to "%s"', (draw, expected) => {
    randomInt.mockReturnValueOnce(draw);
    expect(generateCode()).toBe(expected);
  });

  it('always returns exactly 6 digits (2,000 real draws)', () => {
    for (let i = 0; i < 2000; i++) expect(generateCode()).toMatch(CODE_PATTERN);
  });
});

describe('hmacCode', () => {
  it('matches an independently computed HMAC-SHA256 vector', () => {
    expect(hmacCode(PEPPER, 'verify_email', USER, '004217')).toBe(VECTOR);
  });

  it('binds purpose, user, and pepper', () => {
    expect(hmacCode(PEPPER, 'reset_password', USER, '004217')).not.toBe(VECTOR);
    expect(hmacCode(PEPPER, 'verify_email', OTHER_USER, '004217')).not.toBe(VECTOR);
    expect(hmacCode('ff'.repeat(32), 'verify_email', USER, '004217')).not.toBe(VECTOR);
  });

  it('fits the email_codes_hmac_fmt CHECK (64 lower-case hex)', () => {
    expect(hmacCode(PEPPER, 'recover_vault', USER, '123456')).toMatch(/^[0-9a-f]{64}$/);
  });
});

describe('verifyCode', () => {
  it('accepts the right code and compares with crypto.timingSafeEqual', () => {
    expect(verifyCode(PEPPER, 'verify_email', USER, '004217', VECTOR)).toBe(true);
    expect(timingSafeEqual).toHaveBeenCalledTimes(1);
  });

  it('rejects a wrong code, purpose, or user (still via timingSafeEqual)', () => {
    expect(verifyCode(PEPPER, 'verify_email', USER, '004218', VECTOR)).toBe(false);
    expect(verifyCode(PEPPER, 'reset_password', USER, '004217', VECTOR)).toBe(false);
    expect(verifyCode(PEPPER, 'verify_email', OTHER_USER, '004217', VECTOR)).toBe(false);
    expect(timingSafeEqual).toHaveBeenCalledTimes(3);
  });

  it.each(['4217', '0042170', '00421a', ' 004217', ''])(
    'rejects malformed code %j without comparing',
    (code) => {
      expect(verifyCode(PEPPER, 'verify_email', USER, code, VECTOR)).toBe(false);
      expect(timingSafeEqual).not.toHaveBeenCalled();
    },
  );

  it('rejects a malformed stored HMAC instead of throwing', () => {
    expect(verifyCode(PEPPER, 'verify_email', USER, '004217', VECTOR.slice(2))).toBe(false);
    expect(verifyCode(PEPPER, 'verify_email', USER, '004217', VECTOR.toUpperCase())).toBe(false);
  });
});
