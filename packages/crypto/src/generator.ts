/**
 * Password generator (TRD §9.5). Ambiguous characters (0 O I l 1) are excluded from every set.
 * Index selection uses bitmask rejection sampling on CSPRNG bytes — no modulo, so no bias.
 */
import { LIMITS } from '@securevault/shared';
import { wipe } from './bytes.js';
import { CryptoError } from './errors.js';
import { randomBytes } from './random.js';

export const CHARSETS = {
  upper: 'ABCDEFGHJKLMNPQRSTUVWXYZ',
  lower: 'abcdefghijkmnopqrstuvwxyz',
  digits: '23456789',
  symbols: '!@#$%^&*()-_=+[]{};:,.?',
} as const;

export interface GeneratorOptions {
  length: number;
  upper: boolean;
  lower: boolean;
  digits: boolean;
  symbols: boolean;
}

/** Uniform integer in [0, n) for 1 ≤ n ≤ 256, by masking a byte and rejecting values ≥ n. */
class RandomIndex {
  private pool: Uint8Array = new Uint8Array(0);
  private pos = 0;

  next(n: number): number {
    let mask = 1;
    while (mask < n) mask = (mask << 1) | 1;
    for (;;) {
      if (this.pos >= this.pool.length) {
        wipe(this.pool);
        this.pool = randomBytes(256);
        this.pos = 0;
      }
      const v = (this.pool[this.pos++] ?? 0) & mask;
      if (v < n) return v;
    }
  }

  dispose(): void {
    wipe(this.pool);
  }
}

export function generatePassword(opts: GeneratorOptions): string {
  const { length } = opts;
  if (
    !Number.isInteger(length) ||
    length < LIMITS.generatorMinLength ||
    length > LIMITS.generatorMaxLength
  ) {
    throw new CryptoError('VALIDATION_ERROR');
  }
  const sets = (['upper', 'lower', 'digits', 'symbols'] as const)
    .filter((k) => opts[k])
    .map((k) => CHARSETS[k]);
  if (sets.length === 0) throw new CryptoError('VALIDATION_ERROR');
  const union = sets.join('');
  const rnd = new RandomIndex();
  try {
    const chars: string[] = sets.map((s) => s.charAt(rnd.next(s.length)));
    while (chars.length < length) chars.push(union.charAt(rnd.next(union.length)));
    // Fisher–Yates so the guaranteed characters are not always at the front.
    for (let i = chars.length - 1; i > 0; i--) {
      const j = rnd.next(i + 1);
      const tmp = chars[i] ?? '';
      chars[i] = chars[j] ?? '';
      chars[j] = tmp;
    }
    return chars.join('');
  } finally {
    rnd.dispose();
  }
}
