import type { CookieCategory } from '@securevault/shared';
import { Lock, ShieldCheck, TriangleAlert, UserRound } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../cn.js';

// px, not rem: UI §6.6 sizes (20 px tall, 12/16 caption) must not shrink under the popup's
// 14 px root (below the 11 px legibility floor otherwise).
const pill =
  'inline-flex h-[20px] items-center gap-1 rounded-full px-2 text-[12px] leading-[16px] whitespace-nowrap';

export const CATEGORY_LABEL: Record<CookieCategory, string> = {
  essential: 'Essential',
  functional: 'Functional',
  analytics: 'Analytics',
  advertising: 'Advertising',
  unknown: 'Unknown',
};

const CATEGORY_CLASS: Record<CookieCategory, string> = {
  essential: 'bg-cat-essential-bg text-cat-essential-fg',
  functional: 'bg-cat-functional-bg text-cat-functional-fg',
  analytics: 'bg-cat-analytics-bg text-cat-analytics-fg',
  advertising: 'bg-cat-advertising-bg text-cat-advertising-fg',
  unknown: 'bg-cat-unknown-bg text-cat-unknown-fg',
};

/** Category badge — always carries text, never color alone (UI §6.6, §9.5). */
export function CategoryBadge({ category }: { category: CookieCategory }) {
  return <span className={cn(pill, CATEGORY_CLASS[category])}>{CATEGORY_LABEL[category]}</span>;
}

export function PartyBadge({ party }: { party: 'first' | 'third' }) {
  return (
    <span
      className={cn(
        pill,
        party === 'first'
          ? 'bg-accent-soft text-accent'
          : 'bg-cat-advertising-bg text-cat-advertising-fg',
      )}
    >
      {party === 'first' ? '1st party' : '3rd party'}
    </span>
  );
}

/** Outline flag chip; `warn` for SameSite=None without Secure (UI §6.6). */
export function FlagChip({ children, warn = false }: { children: ReactNode; warn?: boolean }) {
  return (
    <span
      className={cn(
        pill,
        'border',
        warn
          ? 'border-warning bg-warning-soft text-warning'
          : 'border-border-strong text-text-muted',
      )}
    >
      {warn && <TriangleAlert aria-hidden="true" className="size-3" strokeWidth={1.75} />}
      {children}
    </span>
  );
}

export type VaultChipState = 'signed_out' | 'locked' | 'unlocked' | 'no_vault';

/** Popup header chip (UI §6.6, AppFlow P0). */
export function VaultChip({ state }: { state: VaultChipState }) {
  if (state === 'unlocked') {
    return (
      <span className={cn(pill, 'bg-accent-soft text-accent')}>
        <ShieldCheck aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
        Unlocked
      </span>
    );
  }
  if (state === 'locked' || state === 'no_vault') {
    return (
      <span className={cn(pill, 'bg-warning-soft text-warning')}>
        <Lock aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
        Locked
      </span>
    );
  }
  return (
    <span className={cn(pill, 'bg-cat-unknown-bg text-cat-unknown-fg')}>
      <UserRound aria-hidden="true" className="size-3.5" strokeWidth={1.75} />
      Signed out
    </span>
  );
}
