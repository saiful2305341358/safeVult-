import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  AAD,
  ALARMS,
  AUTH,
  CRYPTO,
  DEFAULT_IDLE_TIMEOUT_MIN,
  IDLE_TIMEOUT_OPTIONS_MIN,
  KDF_ARGON2ID,
  KDF_PBKDF2,
  LIMITS,
  STORAGE_KEYS,
} from '../src/index.js';

const trd = readFileSync(new URL('../../../docs/04_TRD.md', import.meta.url), 'utf8');
const schema = readFileSync(new URL('../../../docs/05_Schema.md', import.meta.url), 'utf8');

describe('crypto constants (TRD §9)', () => {
  it('uses the fixed AAD strings and HKDF info from TRD §9.1', () => {
    expect(trd).toContain(`"${AAD.dekPrefix}{userId}"`);
    expect(trd).toContain(`"${AAD.dekRecoveryPrefix}{userId}"`);
    expect(trd).toContain(`"${AAD.itemPrefix}{itemId}:{field}"`);
    expect(trd).toContain(`"${AAD.recoveryKekInfo}"`);
  });

  it('matches the KDF parameters stored in the DB CHECK constraint', () => {
    expect(schema).toContain(
      `"memoryKiB": ${String(KDF_ARGON2ID.memoryKiB)}, "iterations": ${String(KDF_ARGON2ID.iterations)}, "parallelism": ${String(KDF_ARGON2ID.parallelism)}`,
    );
    expect(schema).toContain(`"iterations": ${String(KDF_PBKDF2.iterations)}`);
  });

  it('has a wrapped-DEK length of key + tag and a 32-char Recovery Key', () => {
    expect(CRYPTO.wrappedDekBytes).toBe(CRYPTO.keyBytes + CRYPTO.tagBytes);
    // 20 bytes (secret + checksum) × 8 bits / 5 bits per Base32 char = 32 chars
    expect(((CRYPTO.recoverySecretBytes + CRYPTO.recoveryChecksumBytes) * 8) / 5).toBe(
      CRYPTO.recoveryKeyChars,
    );
    expect(CRYPTO.recoveryKeyChars % CRYPTO.recoveryKeyGroupSize).toBe(0);
  });
});

describe('limits (TRD §8.2, Schema §3)', () => {
  it('ciphertext maxima equal max plaintext UTF-8 bytes (4/char) + tag', () => {
    expect(LIMITS.urlCiphertextMaxBytes).toBe(LIMITS.urlMaxChars * 4 + CRYPTO.tagBytes);
    expect(LIMITS.usernameCiphertextMaxBytes).toBe(LIMITS.usernameMaxChars * 4 + CRYPTO.tagBytes);
    expect(LIMITS.passwordCiphertextMaxBytes).toBe(LIMITS.passwordMaxChars * 4 + CRYPTO.tagBytes);
    expect(schema).toContain(`BETWEEN 16 AND ${String(LIMITS.urlCiphertextMaxBytes)}`);
    expect(schema).toContain(`BETWEEN 16 AND ${String(LIMITS.usernameCiphertextMaxBytes)}`);
  });

  it('keeps generator bounds and account password rules consistent', () => {
    expect(LIMITS.generatorDefaultLength).toBeGreaterThanOrEqual(LIMITS.generatorMinLength);
    expect(LIMITS.generatorDefaultLength).toBeLessThanOrEqual(LIMITS.generatorMaxLength);
    expect(LIMITS.accountPasswordMaxBytes).toBe(72);
    expect(LIMITS.masterPasswordMinChars).toBe(12);
  });

  it('auth timings match TRD §8.4', () => {
    expect(AUTH.codeLifetimeMs).toBe(10 * 60_000);
    expect(AUTH.sessionLifetimeMs).toBe(30 * 24 * 60 * 60_000);
    expect(AUTH.lockoutThreshold).toBe(10);
    expect(AUTH.lockoutDurationMs).toBe(15 * 60_000);
  });
});

describe('storage keys and alarms (TRD §5.3–5.4)', () => {
  const allKeys = [
    ...Object.values(STORAGE_KEYS.local),
    ...Object.values(STORAGE_KEYS.session),
    STORAGE_KEYS.pageTheme,
  ];

  it('are unique, namespaced, and versioned', () => {
    expect(new Set(allKeys).size).toBe(allKeys.length);
    for (const key of [
      ...Object.values(STORAGE_KEYS.local),
      ...Object.values(STORAGE_KEYS.session),
    ]) {
      expect(key).toMatch(/^sv\.[a-zA-Z]+\.v1$/);
    }
  });

  it('are all listed in the TRD storage map', () => {
    const storageMap = trd.slice(trd.indexOf('### 5.3 Storage map'), trd.indexOf('### 5.4'));
    for (const key of allKeys) {
      expect(storageMap).toContain(`\`${key}\``);
    }
    for (const alarm of Object.values(ALARMS)) {
      expect(trd).toContain(`\`${alarm}\``);
    }
  });

  it('offers the default idle timeout among the options', () => {
    expect(IDLE_TIMEOUT_OPTIONS_MIN).toContain(DEFAULT_IDLE_TIMEOUT_MIN);
    expect(DEFAULT_IDLE_TIMEOUT_MIN).toBe(30);
  });
});
