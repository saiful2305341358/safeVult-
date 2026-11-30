import type { CookieCategory, CookieMeta, SiteRecord } from '@securevault/shared';
import { cn } from '../ui/cn.js';
import { CATEGORY_LABEL, Card, CookieRow } from '../ui/components/index.js';

const BAR: Record<CookieCategory, string> = {
  essential: 'bg-cat-essential-fg',
  functional: 'bg-cat-functional-fg',
  analytics: 'bg-cat-analytics-fg',
  advertising: 'bg-cat-advertising-fg',
  unknown: 'bg-cat-unknown-fg',
};
const ORDER: CookieCategory[] = ['essential', 'functional', 'analytics', 'advertising', 'unknown'];

/** Third-party cookies grouped by cookie domain, largest group first (AppFlow P1). */
export function thirdPartyGroups(cookies: readonly CookieMeta[]): [string, CookieMeta[]][] {
  const groups = new Map<string, CookieMeta[]>();
  for (const c of cookies)
    if (c.party === 'third') groups.set(c.domain, [...(groups.get(c.domain) ?? []), c]);
  return [...groups.entries()].sort(
    (a, b) => b[1].length - a[1].length || a[0].localeCompare(b[0]),
  );
}

function Group({ title, cookies }: { title: string; cookies: readonly CookieMeta[] }) {
  return (
    <section aria-label={title} className="flex flex-col">
      <h3 className="py-2 text-body font-semibold text-text">
        {title} <span className="text-text-subtle tabular-nums">({cookies.length})</span>
      </h3>
      <ul>
        {cookies.map((c) => (
          <CookieRow key={`${c.name}|${c.domain}|${c.path}|${String(c.partitioned)}`} cookie={c} />
        ))}
      </ul>
    </section>
  );
}

/** P1 Data / P3 body: summary card + category mini-bar + first/third-party groups. */
export function CookieReportView({ report }: { report: SiteRecord }) {
  const { counts } = report;
  const first = report.cookies.filter((c) => c.party === 'first');
  return (
    <div className="flex flex-col gap-3">
      <Card surface="popup" aria-label="Summary">
        <p className="truncate text-h3 text-text">{report.site}</p>
        <dl className="mt-2 grid grid-cols-3 gap-2 text-center">
          {[
            ['Total', counts.total],
            ['First-party', counts.first],
            ['Third-party', counts.third],
          ].map(([label, n]) => (
            <div key={label} className="rounded-sm bg-bg py-2">
              <dt className="text-caption text-text-muted">{label}</dt>
              <dd className="text-h2 text-text tabular-nums">{n}</dd>
            </div>
          ))}
        </dl>
        <div className="mt-3 flex h-2 overflow-hidden rounded-full bg-surface-2" aria-hidden="true">
          {ORDER.filter((c) => counts.byCategory[c] > 0).map((c) => (
            <span
              key={c}
              className={BAR[c]}
              style={{ width: `${String((counts.byCategory[c] / counts.total) * 100)}%` }}
            />
          ))}
        </div>
        <ul className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-caption text-text-muted">
          {ORDER.map((c) => (
            <li key={c} className="inline-flex items-center gap-1">
              <span aria-hidden="true" className={cn('inline-block size-2 rounded-full', BAR[c])} />
              {CATEGORY_LABEL[c]} <span className="tabular-nums">{counts.byCategory[c]}</span>
            </li>
          ))}
        </ul>
      </Card>
      {first.length > 0 && <Group title={`First-party — ${report.site}`} cookies={first} />}
      {thirdPartyGroups(report.cookies).map(([domain, cookies]) => (
        <Group key={domain} title={`Third-party — ${domain}`} cookies={cookies} />
      ))}
    </div>
  );
}
