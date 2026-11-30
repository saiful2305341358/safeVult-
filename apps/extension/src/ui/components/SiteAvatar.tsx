import { cn } from '../cn.js';

const TINTS = [
  'bg-cat-essential-bg text-cat-essential-fg',
  'bg-cat-functional-bg text-cat-functional-fg',
  'bg-cat-analytics-bg text-cat-analytics-fg',
  'bg-cat-advertising-bg text-cat-advertising-fg',
  'bg-cat-unknown-bg text-cat-unknown-fg',
  'bg-accent-soft text-accent',
] as const;

export function avatarTint(host: string): string {
  let h = 0;
  for (const ch of host) h = (h * 31 + (ch.codePointAt(0) ?? 0)) >>> 0;
  return TINTS[h % TINTS.length] ?? TINTS[0];
}

/** First-letter tile, no favicon fetching (UI §5 — privacy). */
export function SiteAvatar({ host, className }: { host: string; className?: string }) {
  const letter =
    host
      .replace(/^www\./, '')
      .charAt(0)
      .toUpperCase() || '?';
  return (
    <span
      aria-hidden="true"
      className={cn(
        'inline-flex size-7 shrink-0 items-center justify-center rounded-sm text-body font-semibold',
        avatarTint(host),
        className,
      )}
    >
      {letter}
    </span>
  );
}
