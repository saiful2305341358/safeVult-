import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  API_ERROR_CODES,
  API_ERROR_STATUS,
  AppError,
  ERROR_CODES,
  EXTENSION_ERROR_CODES,
  httpStatusFor,
  isApiErrorCode,
  isAppError,
  isErrorCode,
} from '../src/index.js';

/** Parse the "`CODE` 400 · …" list and extension-only list from TRD §8.3. */
function readTrdErrorCodes(): { api: Map<string, number>; extension: string[] } {
  const trd = readFileSync(new URL('../../../docs/04_TRD.md', import.meta.url), 'utf8');
  const section = trd.slice(trd.indexOf('### 8.3 Error format'), trd.indexOf('### 8.4'));
  const apiLine = section.split('\n').find((l) => l.startsWith('`ErrorCode`')) ?? '';
  const extLine = section.split('\n').find((l) => l.startsWith('Extension-only codes')) ?? '';
  const api = new Map<string, number>();
  for (const m of apiLine.matchAll(/`([A-Z_]+)` (\d{3})/g)) {
    api.set(m[1] ?? '', Number(m[2]));
  }
  const extension = [...extLine.matchAll(/`([A-Z_]+)`/g)].map((m) => m[1] ?? '');
  return { api, extension };
}

describe('error code catalogue', () => {
  it('matches TRD §8.3 exactly (codes and HTTP statuses)', () => {
    const trd = readTrdErrorCodes();
    expect(trd.api.size).toBe(19);
    expect(Object.fromEntries(trd.api)).toEqual(API_ERROR_STATUS);
    expect([...EXTENSION_ERROR_CODES]).toEqual(trd.extension);
  });

  it('has no duplicate codes across API and extension lists', () => {
    expect(new Set(ERROR_CODES).size).toBe(ERROR_CODES.length);
    expect(ERROR_CODES).toHaveLength(API_ERROR_CODES.length + EXTENSION_ERROR_CODES.length);
  });

  it('maps API codes to their status and extension-only codes to 500', () => {
    expect(httpStatusFor('VALIDATION_ERROR')).toBe(400);
    expect(httpStatusFor('INVALID_CREDENTIALS')).toBe(401);
    expect(httpStatusFor('ACCOUNT_LOCKED')).toBe(423);
    expect(httpStatusFor('RECOVERY_GRANT_EXPIRED')).toBe(410);
    expect(httpStatusFor('CODE_ATTEMPTS_EXCEEDED')).toBe(429);
    expect(httpStatusFor('NETWORK_ERROR')).toBe(500);
    expect(httpStatusFor('WRONG_MASTER_PASSWORD')).toBe(500);
  });

  it('type guards accept known codes and reject anything else', () => {
    expect(isApiErrorCode('VAULT_EXISTS')).toBe(true);
    expect(isApiErrorCode('DECRYPT_FAILED')).toBe(false);
    expect(isErrorCode('DECRYPT_FAILED')).toBe(true);
    expect(isErrorCode('toString')).toBe(false);
    expect(isErrorCode('__proto__')).toBe(false);
    expect(isErrorCode('not_a_code')).toBe(false);
    expect(isErrorCode(400)).toBe(false);
    expect(isErrorCode(undefined)).toBe(false);
  });
});

describe('AppError', () => {
  it('is a real Error carrying code, message, details, and status', () => {
    const details = { fieldErrors: { email: ['Invalid email'] } };
    const err = new AppError('VALIDATION_ERROR', 'Check the highlighted fields.', details);
    expect(err).toBeInstanceOf(Error);
    expect(err).toBeInstanceOf(AppError);
    expect(err.name).toBe('AppError');
    expect(err.code).toBe('VALIDATION_ERROR');
    expect(err.message).toBe('Check the highlighted fields.');
    expect(err.details).toBe(details);
    expect(err.status).toBe(400);
    expect(typeof err.stack).toBe('string');
  });

  it('keeps the underlying cause for logging', () => {
    const cause = new Error('connection reset');
    const err = new AppError('NETWORK_ERROR', "Can't reach the SecureVault server.", undefined, {
      cause,
    });
    expect(err.cause).toBe(cause);
    expect(err.status).toBe(500);
  });

  it('serializes without stack or cause (TRD §8.3)', () => {
    const withDetails = new AppError('ACCOUNT_LOCKED', 'Too many failed attempts.', {
      retryAfterSeconds: 900,
    });
    expect(JSON.parse(JSON.stringify(withDetails))).toEqual({
      code: 'ACCOUNT_LOCKED',
      message: 'Too many failed attempts.',
      details: { retryAfterSeconds: 900 },
    });

    const plain = new AppError('INTERNAL_ERROR', 'Something went wrong.', undefined, {
      cause: new Error('secret internals'),
    });
    const json = JSON.stringify(plain);
    expect(JSON.parse(json)).toEqual({ code: 'INTERNAL_ERROR', message: 'Something went wrong.' });
    expect(json).not.toContain('stack');
    expect(json).not.toContain('secret internals');
  });

  it('isAppError distinguishes AppError from other errors', () => {
    expect(isAppError(new AppError('NOT_FOUND', 'Not found.'))).toBe(true);
    expect(isAppError(new Error('plain'))).toBe(false);
    expect(isAppError({ code: 'NOT_FOUND', message: 'fake' })).toBe(false);
  });
});
