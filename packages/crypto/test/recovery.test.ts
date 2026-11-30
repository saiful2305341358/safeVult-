import { createHash, randomBytes as nodeRandomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  CROCKFORD_ALPHABET,
  CryptoError,
  createRecoveryKey,
  dekRecoveryAad,
  deriveRecoveryKek,
  formatRecoveryKey,
  generateDek,
  parseRecoveryKey,
  randomBytes,
  unwrapDek,
  wrapDek,
} from '../src/index.js';
import { sha256 } from '../src/sha256.js';

const DISPLAY_RE = /^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$/;
const USER = '11111111-2222-4333-8444-555555555555';
const hex = (b: Uint8Array): string => Buffer.from(b).toString('hex');

function expectTypo(input: string): void {
  try {
    parseRecoveryKey(input);
  } catch (err) {
    expect(err).toBeInstanceOf(CryptoError);
    expect((err as CryptoError).code).toBe('RECOVERY_KEY_TYPO');
    expect((err as CryptoError).message).toBe('This Recovery Key has a typo.');
    return;
  }
  throw new Error(`expected RECOVERY_KEY_TYPO for ${input}`);
}

/** Deterministic secrets (no randomness → the typo sweep below is reproducible). */
function fixedSecret(seed: number): Uint8Array {
  return Uint8Array.from({ length: 16 }, (_, i) => (seed * 37 + i * 101 + 7) & 0xff);
}

describe('sha256 (sync, checksum only)', () => {
  it('matches FIPS 180-4 examples and Node for many lengths', () => {
    expect(hex(sha256(new Uint8Array(0)))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(hex(sha256(new TextEncoder().encode('abc')))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    // Padding boundaries: 55, 56, 63, 64, 65 bytes, plus larger random inputs.
    for (const len of [1, 55, 56, 57, 63, 64, 65, 119, 120, 1000]) {
      const data = nodeRandomBytes(len);
      expect(hex(sha256(data))).toBe(createHash('sha256').update(data).digest('hex'));
    }
  });
});

describe('createRecoveryKey / formatRecoveryKey', () => {
  it('display matches the TRD §9.3 pattern and parses back to the secret', () => {
    for (let i = 0; i < 50; i++) {
      const { secret, display } = createRecoveryKey();
      expect(secret).toHaveLength(16);
      expect(display).toMatch(DISPLAY_RE);
      expect(hex(parseRecoveryKey(display))).toBe(hex(secret));
    }
  });

  it('payload = secret ‖ SHA-256(secret)[0..4) in Crockford Base32', () => {
    const secret = fixedSecret(1);
    const checksum = createHash('sha256').update(secret).digest().subarray(0, 4);
    const payload = Buffer.concat([secret, checksum]);
    // Independent 5-bit encoder over the 160-bit payload.
    const bits = [...payload].map((b) => b.toString(2).padStart(8, '0')).join('');
    let chars = '';
    for (let i = 0; i < bits.length; i += 5) {
      chars += CROCKFORD_ALPHABET.charAt(parseInt(bits.slice(i, i + 5), 2));
    }
    expect(formatRecoveryKey(secret)).toBe(chars.match(/.{4}/g)?.join('-'));
  });

  it('refuses a secret that is not 16 bytes', () => {
    expect(() => formatRecoveryKey(randomBytes(15))).toThrow(CryptoError);
  });
});

describe('parseRecoveryKey — accepted variations', () => {
  const secret = fixedSecret(2);
  const display = formatRecoveryKey(secret);

  it.each([
    ['lower case', display.toLowerCase()],
    ['spaces instead of dashes', display.replaceAll('-', ' ')],
    ['no dashes', display.replaceAll('-', '')],
    ['surrounding whitespace + tabs/newlines', `  ${display.replaceAll('-', '\t')}\n`],
    ['mixed separators', display.replaceAll('-', ' - ')],
  ])('%s', (_label, input) => {
    expect(hex(parseRecoveryKey(input))).toBe(hex(secret));
  });

  it('look-alikes O→0, I→1, L→1 (any case)', () => {
    // Find keys containing 0 and 1 so the substitution is meaningful.
    let hits = 0;
    for (let seed = 0; seed < 200 && hits < 5; seed++) {
      const s = fixedSecret(seed);
      const d = formatRecoveryKey(s);
      if (!d.includes('0') || !d.includes('1')) continue;
      hits++;
      for (const variant of [
        d.replaceAll('0', 'O').replaceAll('1', 'I'),
        d.replaceAll('0', 'o').replaceAll('1', 'l'),
        d.replaceAll('1', 'L'),
      ]) {
        expect(hex(parseRecoveryKey(variant))).toBe(hex(s));
      }
    }
    expect(hits).toBe(5);
  });
});

describe('parseRecoveryKey — typos → RECOVERY_KEY_TYPO', () => {
  it('every single-character substitution at every position (deterministic sample of 8 keys)', () => {
    let checked = 0;
    for (let seed = 0; seed < 8; seed++) {
      const chars = formatRecoveryKey(fixedSecret(seed)).replaceAll('-', '');
      for (let pos = 0; pos < chars.length; pos++) {
        for (const sub of CROCKFORD_ALPHABET) {
          if (sub === chars[pos]) continue;
          expectTypo(chars.slice(0, pos) + sub + chars.slice(pos + 1));
          checked++;
        }
      }
    }
    expect(checked).toBe(8 * 32 * 31);
  });

  it('adjacent transpositions are detected', () => {
    const chars = formatRecoveryKey(fixedSecret(3)).replaceAll('-', '');
    for (let pos = 0; pos < chars.length - 1; pos++) {
      if (chars[pos] === chars[pos + 1]) continue;
      expectTypo(
        chars.slice(0, pos) + chars.charAt(pos + 1) + chars.charAt(pos) + chars.slice(pos + 2),
      );
    }
  });

  it('wrong length, invalid characters, empty input', () => {
    const display = formatRecoveryKey(fixedSecret(4));
    expectTypo(display.slice(0, -1)); // 31 chars
    expectTypo(`${display}A`); // 33 chars
    expectTypo('');
    expectTypo(`${display.slice(0, -1)}U`); // U is not in Crockford
    expectTypo(`${display.slice(0, -1)}*`);
    expectTypo(`${display.slice(0, -1)}é`);
  });
});

describe('deriveRecoveryKek', () => {
  it('a recovery KEK unwraps a DEK wrapped with it; another secret cannot', async () => {
    const { secret, display } = createRecoveryKey();
    const salt = randomBytes(16);
    const dek = generateDek();
    const wrapped = await wrapDek(dek, await deriveRecoveryKek(secret, salt), dekRecoveryAad(USER));
    expect(wrapped.ct).toHaveLength(48);

    // User re-types the key later (lower case, spaces) → same KEK.
    const reparsed = parseRecoveryKey(display.toLowerCase().replaceAll('-', ' '));
    const kek = await deriveRecoveryKek(reparsed, salt);
    expect(hex(await unwrapDek(wrapped, kek, dekRecoveryAad(USER)))).toBe(hex(dek));

    const other = await deriveRecoveryKek(createRecoveryKey().secret, salt);
    await expect(unwrapDek(wrapped, other, dekRecoveryAad(USER))).rejects.toMatchObject({
      code: 'DECRYPT_FAILED',
    });
    const otherSalt = await deriveRecoveryKek(secret, randomBytes(16));
    await expect(unwrapDek(wrapped, otherSalt, dekRecoveryAad(USER))).rejects.toMatchObject({
      code: 'DECRYPT_FAILED',
    });
  });

  it('matches an independent HKDF-SHA256 computation (info = securevault:recovery-kek:v1)', async () => {
    const { hkdfSync } = await import('node:crypto');
    const secret = fixedSecret(5);
    const salt = Uint8Array.from({ length: 16 }, (_, i) => i);
    const expected = Buffer.from(
      hkdfSync('sha256', secret, salt, 'securevault:recovery-kek:v1', 32),
    );
    const reference = await crypto.subtle.importKey('raw', expected, 'AES-GCM', false, [
      'encrypt',
      'decrypt',
    ]);
    const kek = await deriveRecoveryKek(secret, salt);
    const dek = generateDek();
    const w = await wrapDek(dek, reference, 'aad');
    expect(hex(await unwrapDek(w, kek, 'aad'))).toBe(hex(dek));
  });

  it('is non-extractable and validates input sizes', async () => {
    const kek = await deriveRecoveryKek(fixedSecret(6), randomBytes(16));
    expect(kek.extractable).toBe(false);
    await expect(crypto.subtle.exportKey('raw', kek)).rejects.toThrow();
    await expect(deriveRecoveryKek(randomBytes(15), randomBytes(16))).rejects.toBeInstanceOf(
      CryptoError,
    );
    await expect(deriveRecoveryKek(randomBytes(16), randomBytes(17))).rejects.toBeInstanceOf(
      CryptoError,
    );
  });
});
