import { describe, expect, it } from 'vitest';
import {
  BANNED_PASSWORDS,
  CHARSETS,
  CryptoError,
  estimateStrength,
  generatePassword,
  type GeneratorOptions,
} from '../src/index.js';

const ALL: GeneratorOptions = { length: 20, upper: true, lower: true, digits: true, symbols: true };
const CLASSES = ['upper', 'lower', 'digits', 'symbols'] as const;
const AMBIGUOUS = /[0OIl1]/;

/**
 * Upper critical value of χ² with `df` degrees of freedom at p = 1e-4 (Wilson–Hilferty, z = 3.719).
 * p = 1e-4 keeps the false-failure rate at 1 run in 10,000, while real bias (e.g. `byte % 80`, which
 * makes 16 characters 33 % more likely) produces χ² values in the thousands.
 */
function chiSquareCritical(df: number): number {
  const z = 3.719;
  const a = 2 / (9 * df);
  return df * (1 - a + z * Math.sqrt(a)) ** 3;
}

function chiSquare(observed: number[], expected: number[]): number {
  return observed.reduce((sum, o, i) => {
    const e = expected[i] ?? 0;
    return sum + (o - e) ** 2 / e;
  }, 0);
}

describe('generatePassword — constraints', () => {
  it('length bounds 8–64 (inclusive) and rejects 7, 65, non-integers', () => {
    expect(generatePassword({ ...ALL, length: 8 })).toHaveLength(8);
    expect(generatePassword({ ...ALL, length: 64 })).toHaveLength(64);
    for (const length of [7, 65, 0, -1, 12.5, Number.NaN]) {
      expect(() => generatePassword({ ...ALL, length })).toThrow(CryptoError);
    }
  });

  it('rejects all classes disabled', () => {
    expect(() =>
      generatePassword({ length: 20, upper: false, lower: false, digits: false, symbols: false }),
    ).toThrow(CryptoError);
  });

  it('every combination of classes: enabled present, disabled absent, no ambiguous chars', () => {
    for (let mask = 1; mask < 16; mask++) {
      const opts: GeneratorOptions = {
        length: 8,
        upper: (mask & 1) !== 0,
        lower: (mask & 2) !== 0,
        digits: (mask & 4) !== 0,
        symbols: (mask & 8) !== 0,
      };
      for (let i = 0; i < 200; i++) {
        const pw = generatePassword(opts);
        expect(pw).toHaveLength(8);
        expect(pw).not.toMatch(AMBIGUOUS);
        for (const cls of CLASSES) {
          const has = Array.from(pw).some((c) => CHARSETS[cls].includes(c));
          expect(has).toBe(opts[cls]);
        }
      }
    }
  });

  it('charsets match TRD §9.5 exactly and exclude 0 O I l 1', () => {
    expect(CHARSETS.upper).toBe('ABCDEFGHJKLMNPQRSTUVWXYZ');
    expect(CHARSETS.lower).toBe('abcdefghijkmnopqrstuvwxyz');
    expect(CHARSETS.digits).toBe('23456789');
    expect(CHARSETS.symbols).toBe('!@#$%^&*()-_=+[]{};:,.?');
    expect(Object.values(CHARSETS).join('')).not.toMatch(AMBIGUOUS);
  });
});

describe('generatePassword — distribution (10,000 samples, χ² at p = 1e-4)', () => {
  const N = 10_000;
  const L = 16;
  const union = Object.values(CHARSETS).join('');
  const samples = Array.from({ length: N }, () => generatePassword({ ...ALL, length: L }));

  it('per-character frequencies match the expected mix of guaranteed + uniform fill', () => {
    const counts = new Map<string, number>(Array.from(union).map((c) => [c, 0]));
    for (const pw of samples) for (const c of pw) counts.set(c, (counts.get(c) ?? 0) + 1);
    // Each password: one forced char per class (uniform within the class) + (L − 4) uniform over the union.
    const expected = Array.from(union).map((c) => {
      const cls = CLASSES.find((k) => CHARSETS[k].includes(c)) ?? 'upper';
      return N * (1 / CHARSETS[cls].length + (L - 4) / union.length);
    });
    const stat = chiSquare([...counts.values()], expected);
    expect(stat).toBeLessThan(chiSquareCritical(union.length - 1));
  });

  it('class totals show no class bias', () => {
    const observed = CLASSES.map((k) =>
      samples.reduce(
        (n, pw) => n + Array.from(pw).filter((c) => CHARSETS[k].includes(c)).length,
        0,
      ),
    );
    const expected = CLASSES.map((k) => N * (1 + ((L - 4) * CHARSETS[k].length) / union.length));
    expect(chiSquare(observed, expected)).toBeLessThan(chiSquareCritical(3));
  });

  it('shuffle: the class of the first character follows the overall class mix', () => {
    const observed = CLASSES.map(
      (k) => samples.filter((pw) => CHARSETS[k].includes(pw.charAt(0))).length,
    );
    const expected = CLASSES.map(
      (k) => (N * (1 + ((L - 4) * CHARSETS[k].length) / union.length)) / L,
    );
    expect(chiSquare(observed, expected)).toBeLessThan(chiSquareCritical(3));
  });

  it('no duplicates among 10,000 samples', () => {
    expect(new Set(samples).size).toBe(N);
  });
});

describe('estimateStrength (TRD §9.6)', () => {
  it.each([
    // [password, label] — L = length, C = classes
    ['abcdefghijk', 'Weak'], // L 11
    ['Abcdefghij1', 'Weak'], // L 11, C 3
    ['abcdefghijklmnopqrstuvwxyz', 'Weak'], // L 26, C 1
    ['abcdefghijk1', 'Fair'], // L 12, C 2
    ['Abcdefghijk1', 'Fair'], // L 12, C 3
    ['abcdefghijkl1', 'Fair'], // L 13, C 2
    ['Abcdefghij1!', 'Good'], // L 12, C 4
    ['abcdefghijklm1', 'Good'], // L 14, C 2
    ['abcdefghijklmnop1', 'Good'], // L 17, C 2
    ['Abcdefghijkl1!', 'Strong'], // L 14, C 4
    ['abcdefghijklmnopq1', 'Strong'], // L 18, C 2
    ['correct horse battery staple', 'Strong'], // L 28, C 2 (space is a symbol)
  ])('%s → %s', (pw, label) => {
    const s = estimateStrength(pw);
    expect(s.label).toBe(label);
    expect(s.score).toBe(['Weak', 'Fair', 'Good', 'Strong'].indexOf(label));
  });

  it('repeated single character is Weak at any length', () => {
    expect(estimateStrength('a'.repeat(30)).label).toBe('Weak');
    expect(estimateStrength('!'.repeat(64)).label).toBe('Weak');
  });

  it('banned list has 20 entries, each Weak (any case)', () => {
    expect(BANNED_PASSWORDS).toHaveLength(20);
    expect(BANNED_PASSWORDS).toContain('securevault');
    for (const pw of BANNED_PASSWORDS) {
      expect(estimateStrength(pw).label).toBe('Weak');
      expect(estimateStrength(pw.toUpperCase()).label).toBe('Weak');
    }
    // Long banned-looking but not equal → judged on rules.
    expect(estimateStrength('SecureVault-2026!x').label).toBe('Strong');
  });

  it('email local-part is Weak even when long and mixed', () => {
    const email = 'Jane.Doe-2026@example.com';
    expect(estimateStrength('jane.doe-2026', { email }).label).toBe('Weak');
    expect(estimateStrength('jane.doe-2026').label).toBe('Fair');
    expect(estimateStrength('x', { email: '@example.com' }).label).toBe('Weak');
  });

  it('counts code points: 12 emoji-containing chars is 12, not UTF-16 units', () => {
    expect(estimateStrength('ab🔐🔐🔐🔐🔐🔐🔐🔐🔐').label).toBe('Weak'); // 11 code points
    expect(estimateStrength('ab🔐🔐🔐🔐🔐🔐🔐🔐🔐🔐').label).toBe('Fair'); // 12, C 2
  });

  it('generated passwords at the default length are Strong', () => {
    for (let i = 0; i < 100; i++) {
      expect(estimateStrength(generatePassword(ALL)).label).toBe('Strong');
    }
  });
});
