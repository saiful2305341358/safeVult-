import type { Settings } from '@securevault/shared';
import { Check, KeyRound, Plus, TriangleAlert, Wand2 } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { relativeTime, sitesWithMultipleAccounts } from '../../lib/format.js';
import { send } from '../../lib/messaging.js';
import { Alert, Card, EmptyState, SiteAvatar, Skeleton } from '../../ui/components/index.js';
import { PageHeader } from '../layouts/AppLayout.js';
import { useVaultList } from '../use-vault-list.js';

export const EMPTY_VAULT_TITLE = 'No saved logins yet';
export const EMPTY_VAULT_TEXT =
  'No saved logins yet. Log in to any website and SecureVault will offer to save it, or add one manually.';

export const actionLink =
  'inline-flex h-10 items-center gap-2 rounded-sm px-4 text-body font-semibold transition-colors duration-120';
export const primaryLink = `${actionLink} bg-primary text-on-primary hover:bg-primary-hover`;
export const secondaryLink = `${actionLink} border border-border-strong bg-surface-raised text-text hover:bg-surface-2`;

export function idleLabel(minutes: Settings['idleTimeoutMinutes']): string {
  return minutes === 0 ? 'Only when the browser closes' : `${String(minutes)} min idle`;
}

function Stat({ label, value }: { label: string; value: ReactNode }) {
  return (
    <Card className="flex flex-col gap-2">
      <span className="text-small text-text-muted">{label}</span>
      <span className="text-h2 text-text tabular-nums">{value}</span>
    </Card>
  );
}

/** D11 Dashboard home (AppFlow §5). */
export function Home() {
  const { items, error } = useVaultList();
  const [recovery, setRecovery] = useState<{ confirmed: boolean } | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);

  useEffect(() => {
    void send('recovery.status').then(setRecovery, () => undefined);
    void send('settings.get').then(setSettings, () => undefined);
  }, []);

  const valid = items?.filter((i) => i.decryptError !== true) ?? [];
  const recent = [...valid].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 5);

  return (
    <>
      <PageHeader
        title="Dashboard"
        action={
          <div className="flex gap-2">
            <Link to="/generator" className={secondaryLink}>
              <Wand2 aria-hidden="true" className="size-4" strokeWidth={1.75} />
              Generate password
            </Link>
            <Link to="/passwords/new" className={primaryLink}>
              <Plus aria-hidden="true" className="size-4" strokeWidth={1.75} />
              Add password
            </Link>
          </div>
        }
      />
      {error !== null && <Alert variant="danger">{error}</Alert>}
      <section
        aria-label="Summary"
        className="grid grid-cols-1 gap-4 sm:grid-cols-2 min-[1100px]:grid-cols-4"
        aria-busy={items === null}
      >
        <Stat
          label="Saved logins"
          value={items === null ? <Skeleton className="h-7 w-12" /> : valid.length}
        />
        <Stat
          label="Sites with multiple accounts"
          value={
            items === null ? <Skeleton className="h-7 w-12" /> : sitesWithMultipleAccounts(items)
          }
        />
        <Stat
          label="Recovery Key"
          value={
            recovery === null ? (
              <Skeleton className="h-7 w-24" />
            ) : recovery.confirmed ? (
              <span className="inline-flex items-center gap-2 text-success">
                <Check aria-hidden="true" className="size-5" strokeWidth={2} /> Saved
              </span>
            ) : (
              <Link
                to="/recovery"
                className="inline-flex items-center gap-2 text-warning hover:underline"
              >
                <TriangleAlert aria-hidden="true" className="size-5" strokeWidth={1.75} /> Not
                confirmed
              </Link>
            )
          }
        />
        <Stat
          label="Vault locks after"
          value={
            settings === null ? (
              <Skeleton className="h-7 w-24" />
            ) : (
              idleLabel(settings.idleTimeoutMinutes)
            )
          }
        />
      </section>

      <section aria-labelledby="recent-h" className="mt-8">
        <h2 id="recent-h" className="mb-3 text-h2">
          Recently updated
        </h2>
        {items === null ? (
          <div aria-busy="true" className="flex flex-col gap-2">
            {[0, 1, 2].map((i) => (
              <Skeleton key={i} className="h-13 w-full" />
            ))}
          </div>
        ) : valid.length === 0 ? (
          <Card>
            <EmptyState
              icon={KeyRound}
              title={EMPTY_VAULT_TITLE}
              description={EMPTY_VAULT_TEXT}
              action={
                <Link to="/passwords/new" className={primaryLink}>
                  Add password
                </Link>
              }
            />
          </Card>
        ) : (
          <ul className="divide-y divide-border overflow-hidden rounded-md border border-border">
            {recent.map((i) => (
              <li key={i.id}>
                <Link
                  to={`/passwords/${i.id}`}
                  className="flex h-13 items-center gap-3 px-4 hover:bg-surface-2"
                >
                  <SiteAvatar host={i.host} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-body font-semibold text-text">
                      {i.host}
                    </span>
                    <span className="block truncate text-small text-text-muted">
                      {i.username || '(no username)'}
                    </span>
                  </span>
                  <span className="text-caption text-text-subtle">{relativeTime(i.updatedAt)}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </section>
    </>
  );
}
