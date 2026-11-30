/**
 * Password strength label for the UI (TRD §9.6). Not security-critical: it only guides the user
 * when choosing a Master Password or a site password.
 */
export type StrengthLabel = 'Weak' | 'Fair' | 'Good' | 'Strong';
export interface Strength {
  score: 0 | 1 | 2 | 3;
  label: StrengthLabel;
}

/** The 20-entry banned list (TRD §9.6); compared case-insensitively against the whole input. */
export const BANNED_PASSWORDS: readonly string[] = [
  'password',
  'password1',
  'password123',
  '123456',
  '12345678',
  '123456789',
  '1234567890',
  '123123',
  '111111',
  'qwerty',
  'qwerty123',
  'qwertyuiop',
  '1q2w3e4r',
  'abc123',
  'letmein',
  'welcome',
  'iloveyou',
  'admin',
  'monkey',
  'securevault',
];

const WEAK: Strength = { score: 0, label: 'Weak' };

export function characterClasses(pw: string): number {
  return [/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9]/].filter((re) => re.test(pw)).length;
}

/** `email`'s local part (before `@`) is treated as banned too — TRD §9.6. */
export function estimateStrength(pw: string, opts: { email?: string } = {}): Strength {
  const lower = pw.toLowerCase();
  const localPart = opts.email?.split('@')[0]?.toLowerCase() ?? '';
  if (
    /^(.)\1+$/u.test(pw) ||
    BANNED_PASSWORDS.includes(lower) ||
    (localPart.length > 0 && lower === localPart)
  ) {
    return WEAK;
  }
  const L = Array.from(pw).length; // code points, as users count them (same as shared charCount)
  const C = characterClasses(pw);
  if ((L >= 18 && C >= 2) || (L >= 14 && C === 4)) return { score: 3, label: 'Strong' };
  if ((L >= 14 && C >= 2) || (L >= 12 && C === 4)) return { score: 2, label: 'Good' };
  if (L >= 12 && C >= 2) return { score: 1, label: 'Fair' };
  return WEAK;
}
