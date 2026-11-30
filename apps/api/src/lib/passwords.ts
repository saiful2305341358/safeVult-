/**
 * Account-password hashing (TRD §8.4, Schema §5.2): bcryptjs, cost 12. Account passwords only
 * sign in to the server — they never decrypt the vault.
 */
import { AUTH, LIMITS } from '@securevault/shared';
import bcrypt from 'bcryptjs';

/**
 * Valid cost-12 hash of a random throwaway secret nobody knows. Login with an unknown email
 * still runs `bcrypt.compare` against it so response time doesn't reveal whether the account
 * exists (TRD §12.14). A constant avoids a ~250 ms hash at startup.
 */
export const DUMMY_HASH = '$2b$12$IEQM2Z.L/ehdfT.oFj5J6ehV0Y4VMw2gLsf1PFGlZjg0XadZ8x02a';

/** Same shape as the `users_password_hash_fmt` CHECK (Schema §3). */
export const BCRYPT_HASH_PATTERN = /^\$2[aby]\$12\$.{53}$/;

export function utf8ByteLength(value: string): number {
  return Buffer.byteLength(value, 'utf8');
}

/** bcrypt silently ignores bytes after 72: refuse such input instead of truncating it. */
export function fitsBcrypt(password: string): boolean {
  return utf8ByteLength(password) <= LIMITS.accountPasswordMaxBytes;
}

/**
 * Hash an account password. Callers validate length rules first (zod, plan step 1.6); this is
 * the last line of defence against silent truncation.
 */
export async function hashPassword(password: string): Promise<string> {
  if (password === '' || !fitsBcrypt(password)) {
    throw new RangeError('Account password must be 1–72 UTF-8 bytes before hashing.');
  }
  return bcrypt.hash(password, AUTH.bcryptCost);
}

/**
 * Check a password against a stored hash. With `null` (unknown user) or an over-long password
 * it still spends one bcrypt comparison on `DUMMY_HASH` and returns false.
 */
export async function verifyPassword(password: string, hash: string | null): Promise<boolean> {
  const usable = hash !== null && fitsBcrypt(password);
  const matches = await bcrypt.compare(password, usable ? hash : DUMMY_HASH);
  return usable && matches;
}
