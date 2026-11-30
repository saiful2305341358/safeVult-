import type { CookieMeta } from '@securevault/shared';
import { ChevronDown } from 'lucide-react';
import { useId, useState } from 'react';
import { cn } from '../cn.js';
import { CategoryBadge, FlagChip } from './Badge.js';

const pad = (n: number): string => String(n).padStart(2, '0');

/** `YYYY-MM-DD HH:mm` in local time (UI §6.15). */
export function formatExactExpiry(epochSeconds: number): string {
  const d = new Date(epochSeconds * 1000);
  return `${String(d.getFullYear())}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function expirySummary(
  c: Pick<CookieMeta, 'session' | 'expiresAt'>,
  now = Date.now(),
): string {
  if (c.session || c.expiresAt === null) return 'Session';
  const days = Math.round((c.expiresAt * 1000 - now) / 86_400_000);
  if (days <= 0) return 'Expires today';
  if (days < 60) return `${String(days)} ${days === 1 ? 'day' : 'days'}`;
  const months = Math.round(days / 30);
  if (months < 24) return `${String(months)} months`;
  return `${String(Math.round(days / 365))} years`;
}

const SAME_SITE_LABEL: Record<CookieMeta['sameSite'], string | null> = {
  no_restriction: 'SameSite=None',
  lax: 'SameSite=Lax',
  strict: 'SameSite=Strict',
  unspecified: null,
};

/**
 * Collapsible cookie row (UI §6.15). SECURITY: TRD §12.7 — `CookieMeta` has no value; nothing
 * here could display one.
 */
export function CookieRow({ cookie }: { cookie: CookieMeta }) {
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const sameSite = SAME_SITE_LABEL[cookie.sameSite];
  return (
    <li className="border-b border-border last:border-b-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => {
          setOpen((o) => !o);
        }}
        className="flex min-h-11 w-full items-center gap-3 px-1 py-1.5 text-left hover:bg-surface-2"
      >
        <span className="flex min-w-0 flex-1 flex-col">
          <span title={cookie.name} className="truncate text-body font-semibold text-text">
            {cookie.name}
          </span>
          <span className="truncate text-small text-text-muted">
            {cookie.provider ?? cookie.domain}
          </span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          <CategoryBadge category={cookie.category} />
          <span className="text-caption text-text-subtle tabular-nums">
            {expirySummary(cookie)}
          </span>
        </span>
        <ChevronDown
          aria-hidden="true"
          strokeWidth={1.75}
          className={cn(
            'size-4 shrink-0 text-text-subtle transition-transform duration-200',
            open && 'rotate-180',
          )}
        />
      </button>
      {open && (
        <div id={panelId} className="flex flex-col gap-2 px-1 pb-3 text-small text-text-muted">
          <p>
            {cookie.description ?? 'No description available.'}
            {cookie.guessed ? ' (Guessed from its name.)' : ''}
          </p>
          <p>
            <span className="text-text-subtle">Domain</span> {cookie.domain} ·{' '}
            <span className="text-text-subtle">Path</span> {cookie.path}
          </p>
          <div className="flex flex-wrap gap-1">
            {cookie.secure && <FlagChip>Secure</FlagChip>}
            {cookie.httpOnly && <FlagChip>HttpOnly</FlagChip>}
            {sameSite !== null && (
              <FlagChip warn={cookie.sameSite === 'no_restriction' && !cookie.secure}>
                {sameSite}
              </FlagChip>
            )}
            {cookie.partitioned && <FlagChip>Partitioned</FlagChip>}
          </div>
          <p className="tabular-nums">
            <span className="text-text-subtle">Expires</span>{' '}
            {cookie.session || cookie.expiresAt === null
              ? 'When the browser closes'
              : formatExactExpiry(cookie.expiresAt)}
          </p>
        </div>
      )}
    </li>
  );
}
