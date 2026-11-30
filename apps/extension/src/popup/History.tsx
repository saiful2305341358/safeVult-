import type { SiteRecord, SiteSummary } from '@securevault/shared';
import { ArrowLeft, History as HistoryIcon, Search } from 'lucide-react';
import { useEffect, useState } from 'react';
import { relativeTime, shortDate } from '../lib/format.js';
import { send } from '../lib/messaging.js';
import {
  Alert,
  Button,
  ConfirmDialog,
  EmptyState,
  SearchInput,
  SkeletonRows,
} from '../ui/components/index.js';
import { CookieReportView } from './CookieReportView.js';

export const P2 = {
  empty:
    'No sites recorded yet. Browse normally and SecureVault will list the sites you visit here.',
  emptyPaused: 'Tracking is paused. Turn it on to start recording sites.',
  confirm: "Delete all browsing history recorded by SecureVault? This can't be undone.",
} as const;
export const HISTORY_SEARCH_DEBOUNCE_MS = 150;

/** P2 — History list; P3 detail on click; back keeps the query (AppFlow §4). */
export function History({ paused, onResume }: { paused: boolean; onResume: () => void }) {
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [sites, setSites] = useState<SiteSummary[] | null>(null);
  const [error, setError] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [clearing, setClearing] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => {
      setDebounced(query);
    }, HISTORY_SEARCH_DEBOUNCE_MS);
    return () => {
      clearTimeout(t);
    };
  }, [query]);

  useEffect(() => {
    let live = true;
    send('history.list', debounced === '' ? {} : { query: debounced }).then(
      (r) => {
        if (live) setSites(r.sites);
      },
      () => {
        if (live) setError(true);
      },
    );
    return () => {
      live = false;
    };
  }, [debounced]);

  if (open !== null) {
    return (
      <SiteDetail
        site={open}
        onBack={() => {
          setOpen(null);
        }}
      />
    );
  }

  const clear = async (): Promise<void> => {
    setClearing(true);
    try {
      await send('history.clear');
      setSites([]);
      setQuery('');
      setDebounced('');
    } finally {
      setClearing(false);
      setConfirm(false);
    }
  };

  const hasAny = sites !== null && (sites.length > 0 || debounced !== '');
  return (
    <div className="flex flex-col gap-3">
      {hasAny && (
        <div className="flex items-center gap-2">
          <SearchInput
            label="Search sites"
            placeholder="Search sites"
            value={query}
            onChange={setQuery}
            className="flex-1"
          />
          <Button
            variant="danger-ghost"
            size="sm"
            onClick={() => {
              setConfirm(true);
            }}
          >
            Clear history
          </Button>
        </div>
      )}
      {error && <Alert variant="danger">Something went wrong. Please try again.</Alert>}
      {sites === null ? (
        <SkeletonRows rows={3} label="Loading history" />
      ) : sites.length === 0 && debounced !== '' ? (
        <EmptyState icon={Search} title={`No sites match "${debounced}".`} />
      ) : sites.length === 0 ? (
        paused ? (
          <EmptyState
            icon={HistoryIcon}
            title={P2.emptyPaused}
            action={
              <Button variant="secondary" onClick={onResume}>
                Turn on
              </Button>
            }
          />
        ) : (
          <EmptyState icon={HistoryIcon} title={P2.empty} />
        )
      ) : (
        <ul className="divide-y divide-border">
          {sites.map((s) => (
            <li key={s.site}>
              <button
                type="button"
                onClick={() => {
                  setOpen(s.site);
                }}
                className="flex w-full items-center gap-3 px-1 py-2 text-left hover:bg-surface-2"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-body font-semibold text-text">{s.site}</span>
                  <span className="block text-caption text-text-muted">
                    {relativeTime(s.lastVisitAt)} · {s.visitCount}{' '}
                    {s.visitCount === 1 ? 'visit' : 'visits'}
                  </span>
                </span>
                <span className="text-right text-caption text-text-muted tabular-nums">
                  {s.counts.total} cookies
                  <span className="block text-text-subtle">
                    {s.counts.first} first · {s.counts.third} third
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
      <ConfirmDialog
        open={confirm}
        title={P2.confirm}
        confirmLabel="Delete"
        danger
        busy={clearing}
        onConfirm={() => void clear()}
        onCancel={() => {
          setConfirm(false);
        }}
      />
    </div>
  );
}

/** P3 — History detail. */
function SiteDetail({ site, onBack }: { site: string; onBack: () => void }) {
  const [record, setRecord] = useState<SiteRecord | null>(null);
  const [error, setError] = useState(false);
  useEffect(() => {
    send('history.get', { site }).then(setRecord, () => {
      setError(true);
    });
  }, [site]);
  return (
    <div className="flex flex-col gap-3">
      <button
        type="button"
        onClick={onBack}
        className="inline-flex h-8 w-fit items-center gap-1 rounded-sm px-2 text-body text-text-muted hover:bg-surface-2"
      >
        <ArrowLeft aria-hidden="true" className="size-4" strokeWidth={1.75} /> Back
      </button>
      {error && <Alert variant="danger">Something went wrong. Please try again.</Alert>}
      {record === null ? (
        !error && <SkeletonRows rows={3} label="Loading site" />
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-small">
            <dt className="text-text-muted">First seen</dt>
            <dd className="text-text">{shortDate(record.firstVisitAt)}</dd>
            <dt className="text-text-muted">Last visit</dt>
            <dd className="text-text">{relativeTime(record.lastVisitAt)}</dd>
            <dt className="text-text-muted">Visits</dt>
            <dd className="text-text tabular-nums">{record.visitCount}</dd>
            <dt className="text-text-muted">Third-party domains contacted</dt>
            <dd className="text-text tabular-nums">{record.thirdPartySites.length}</dd>
          </dl>
          <CookieReportView report={record} />
        </>
      )}
    </div>
  );
}
