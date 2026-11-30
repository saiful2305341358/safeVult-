/** Display helpers shared by popup and dashboard (TRD §3: lib/format.ts). */

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 86_400_000],
  ['month', 30 * 86_400_000],
  ['week', 7 * 86_400_000],
  ['day', 86_400_000],
  ['hour', 3_600_000],
  ['minute', 60_000],
];

const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' });

/** "5 minutes ago", "yesterday", "just now". */
export function relativeTime(at: number | string, now: number = Date.now()): string {
  const t = typeof at === 'string' ? Date.parse(at) : at;
  const diff = t - now;
  const abs = Math.abs(diff);
  if (abs < 60_000) return 'just now';
  for (const [unit, ms] of UNITS) {
    if (abs >= ms) return rtf.format(Math.round(diff / ms), unit);
  }
  return 'just now';
}

/** "Nov 30, 2026" */
export function shortDate(at: number | string): string {
  return new Date(at).toLocaleDateString('en', { year: 'numeric', month: 'short', day: 'numeric' });
}

/** Count of origins that have more than one saved login (D11 card). */
export function sitesWithMultipleAccounts(
  items: readonly { origin: string; decryptError?: boolean }[],
): number {
  const counts = new Map<string, number>();
  for (const i of items)
    if (i.decryptError !== true) counts.set(i.origin, (counts.get(i.origin) ?? 0) + 1);
  return [...counts.values()].filter((n) => n > 1).length;
}
