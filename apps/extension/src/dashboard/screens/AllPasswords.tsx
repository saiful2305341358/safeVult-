import type { VaultItemSummary } from '@securevault/shared';
import { Copy, KeyRound, Plus, Search, TriangleAlert } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { relativeTime } from '../../lib/format.js';
import { send } from '../../lib/messaging.js';
import {
  Alert,
  Card,
  ConfirmDialog,
  EmptyState,
  RowMenu,
  SearchInput,
  SiteAvatar,
  SkeletonRows,
  Table,
  Td,
  Th,
  Tr,
  useToast,
} from '../../ui/components/index.js';
import { COPIED_TOAST, copySecret } from '../clipboard.js';
import { messageFor } from '../errors.js';
import { PageHeader } from '../layouts/AppLayout.js';
import { useVaultList } from '../use-vault-list.js';
import { EMPTY_VAULT_TEXT, EMPTY_VAULT_TITLE, primaryLink } from './Home.js';

export const SEARCH_DEBOUNCE_MS = 100;

/** Case-insensitive match on host, URL or username (AppFlow D12). */
export function matches(item: VaultItemSummary, q: string): boolean {
  const needle = q.trim().toLowerCase();
  if (needle === '') return true;
  return [item.host, item.url, item.username].some((v) => v.toLowerCase().includes(needle));
}

function useDebounced<T>(value: T, ms: number): T {
  const [v, setV] = useState(value);
  useEffect(() => {
    const t = setTimeout(() => {
      setV(value);
    }, ms);
    return () => {
      clearTimeout(t);
    };
  }, [value, ms]);
  return v;
}

const iconBtn =
  'flex size-8 items-center justify-center rounded-sm text-text-muted hover:bg-surface-2 hover:text-text';

/** D12 All Passwords (AppFlow §5). */
export function AllPasswords() {
  const navigate = useNavigate();
  const toast = useToast();
  const { items, error, setItems } = useVaultList();
  const [query, setQuery] = useState('');
  const q = useDebounced(query, SEARCH_DEBOUNCE_MS);
  const [toDelete, setToDelete] = useState<VaultItemSummary | null>(null);
  const [deleting, setDeleting] = useState(false);

  const shown = useMemo(() => (items ?? []).filter((i) => matches(i, q)), [items, q]);

  const copyPassword = async (item: VaultItemSummary): Promise<void> => {
    try {
      const full = await send('vault.getItem', { id: item.id, reveal: true });
      if (full.password === undefined) throw new Error('no password');
      await copySecret(full.password);
      toast.show({ message: COPIED_TOAST.password });
    } catch (err) {
      toast.show({ kind: 'error', message: messageFor(err) });
    }
  };

  const copyUsername = async (item: VaultItemSummary): Promise<void> => {
    await navigator.clipboard.writeText(item.username);
    toast.show({ message: 'Username copied' });
  };

  const confirmDelete = async (): Promise<void> => {
    if (toDelete === null) return;
    setDeleting(true);
    try {
      await send('vault.delete', { id: toDelete.id });
      setItems((cur) => cur?.filter((i) => i.id !== toDelete.id) ?? null);
      toast.show({ message: 'Login deleted' });
      setToDelete(null);
    } catch (err) {
      toast.show({ kind: 'error', message: messageFor(err) });
    } finally {
      setDeleting(false);
    }
  };

  return (
    <>
      <PageHeader
        title="All Passwords"
        action={
          <Link to="/passwords/new" className={primaryLink}>
            <Plus aria-hidden="true" className="size-4" strokeWidth={1.75} />
            Add password
          </Link>
        }
      />
      {error !== null && <Alert variant="danger">{error}</Alert>}
      {items === null ? (
        <SkeletonRows rows={6} label="Loading logins" rowClassName="h-13" />
      ) : items.length === 0 ? (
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
        <div className="flex flex-col gap-4">
          <SearchInput
            label="Search logins"
            placeholder="Search sites and usernames"
            value={query}
            onChange={setQuery}
            className="max-w-md"
          />
          {shown.length === 0 ? (
            <EmptyState icon={Search} title={`No logins match "${q}"`} />
          ) : (
            <Table aria-label="Saved logins">
              <thead>
                <tr>
                  <Th>Site</Th>
                  <Th>Username</Th>
                  <Th>Last updated</Th>
                  <Th className="w-1 text-right">
                    <span className="sr-only">Actions</span>
                  </Th>
                </tr>
              </thead>
              <tbody>
                {shown.map((item) => (
                  <Tr key={item.id}>
                    {item.decryptError === true ? (
                      <Td colSpan={3}>
                        <span className="inline-flex items-center gap-2 text-warning">
                          <TriangleAlert aria-hidden="true" className="size-4" strokeWidth={1.75} />
                          Can&apos;t decrypt this item
                        </span>
                      </Td>
                    ) : (
                      <>
                        <Td>
                          <Link
                            to={`/passwords/${item.id}`}
                            className="flex items-center gap-3 hover:underline"
                          >
                            <SiteAvatar host={item.host} />
                            <span className="truncate font-semibold">{item.host}</span>
                          </Link>
                        </Td>
                        <Td className="max-w-60 truncate text-text-muted">
                          {item.username || '(no username)'}
                        </Td>
                        <Td className="text-small whitespace-nowrap text-text-subtle">
                          {relativeTime(item.updatedAt)}
                        </Td>
                      </>
                    )}
                    <Td>
                      <div className="flex items-center justify-end gap-1">
                        {item.decryptError !== true && (
                          <>
                            <button
                              type="button"
                              className={iconBtn}
                              aria-label={`Copy username for ${item.host}`}
                              title="Copy username"
                              onClick={() => void copyUsername(item)}
                            >
                              <Copy aria-hidden="true" className="size-4" strokeWidth={1.75} />
                            </button>
                            <button
                              type="button"
                              className={iconBtn}
                              aria-label={`Copy password for ${item.host}`}
                              title="Copy password"
                              onClick={() => void copyPassword(item)}
                            >
                              <KeyRound aria-hidden="true" className="size-4" strokeWidth={1.75} />
                            </button>
                          </>
                        )}
                        <RowMenu
                          label={`More actions for ${item.decryptError === true ? 'this item' : item.host}`}
                          items={[
                            ...(item.decryptError === true
                              ? []
                              : [
                                  {
                                    label: 'View',
                                    onSelect: () => void navigate(`/passwords/${item.id}`),
                                  },
                                  {
                                    label: 'Edit',
                                    onSelect: () => void navigate(`/passwords/${item.id}/edit`),
                                  },
                                ]),
                            {
                              label: 'Delete',
                              danger: true,
                              onSelect: () => {
                                setToDelete(item);
                              },
                            },
                          ]}
                        />
                      </div>
                    </Td>
                  </Tr>
                ))}
              </tbody>
            </Table>
          )}
        </div>
      )}
      <ConfirmDialog
        open={toDelete !== null}
        title={
          toDelete?.decryptError === true
            ? 'Delete this item?'
            : `Delete login for ${toDelete?.host ?? ''} (${toDelete?.username || 'no username'})?`
        }
        confirmLabel="Delete"
        danger
        busy={deleting}
        onConfirm={() => void confirmDelete()}
        onCancel={() => {
          setToDelete(null);
        }}
      >
        This can&apos;t be undone.
      </ConfirmDialog>
    </>
  );
}
