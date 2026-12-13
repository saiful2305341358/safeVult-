import type { VaultItemDTO, VaultItemSummary } from '@securevault/shared';
import { Eye, EyeOff, Pencil, Trash2 } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { shortDate } from '../../lib/format.js';
import { send } from '../../lib/messaging.js';
import {
  Alert,
  Button,
  CipherBlock,
  ConfirmDialog,
  CopyButton,
  SiteAvatar,
  SkeletonRows,
  Tabs,
  useToast,
} from '../../ui/components/index.js';
import { COPIED_TOAST, copySecret } from '../clipboard.js';
import { messageFor } from '../errors.js';
import { useItemNotFound } from './use-item-not-found.js';

export const ENCRYPTED_FOOTNOTE =
  'AES-256-GCM, 96-bit IV, AAD = item ID + field name. The server stores exactly these bytes and cannot decrypt them.';

const FIELDS = [
  { key: 'url', label: 'URL' },
  { key: 'username', label: 'Username' },
  { key: 'password', label: 'Password' },
] as const;

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="grid grid-cols-[140px_1fr] items-center gap-4 border-b border-border py-3 last:border-b-0">
      <dt className="text-small text-text-muted">{label}</dt>
      <dd className="flex min-w-0 items-center gap-2 text-body text-text">{children}</dd>
    </div>
  );
}

/**
 * D14 Password detail — Encrypted (as stored on server) / Decrypted tabs (AppFlow §5).
 * Keyed by item id so every detail page opens fresh: Encrypted tab, password masked (D-26).
 */
export function PasswordDetail() {
  const { id = '' } = useParams();
  return <PasswordDetailView key={id} id={id} />;
}

function PasswordDetailView({ id }: { id: string }) {
  const navigate = useNavigate();
  const toast = useToast();
  const notFound = useItemNotFound();
  const [item, setItem] = useState<VaultItemSummary | null>(null);
  const [password, setPassword] = useState<string | null>(null);
  const [encrypted, setEncrypted] = useState<VaultItemDTO | null>(null);
  // D-26: Encrypted is the default on every open; Decrypted only after the user clicks it.
  const [tab, setTab] = useState<'decrypted' | 'encrypted'>('encrypted');
  const [error, setError] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    // Password stays hidden: reveal:false until the user presses Show.
    send('vault.getItem', { id, reveal: false }).then(setItem, (err: unknown) => {
      if (!notFound(err)) setError(messageFor(err));
    });
  }, [id, notFound]);

  useEffect(() => {
    if (tab !== 'encrypted' || encrypted !== null) return;
    send('vault.getEncrypted', { id }).then(setEncrypted, (err: unknown) => {
      if (!notFound(err)) setError(messageFor(err));
    });
  }, [tab, encrypted, id, notFound]);

  const reveal = async (): Promise<string> => {
    const full = await send('vault.getItem', { id, reveal: true });
    if (full.password === undefined) throw new Error('missing password');
    return full.password;
  };

  const toggleShow = async (): Promise<void> => {
    if (password !== null) {
      setPassword(null);
      return;
    }
    try {
      setPassword(await reveal());
    } catch (err) {
      if (!notFound(err)) toast.show({ kind: 'error', message: messageFor(err) });
    }
  };

  const remove = async (): Promise<void> => {
    setDeleting(true);
    try {
      await send('vault.delete', { id });
      toast.show({ message: 'Login deleted' });
      void navigate('/passwords', { replace: true });
    } catch (err) {
      if (!notFound(err)) toast.show({ kind: 'error', message: messageFor(err) });
      setDeleting(false);
      setConfirmDelete(false);
    }
  };

  if (item === null) {
    return error !== null ? (
      <Alert variant="danger">{error}</Alert>
    ) : (
      <SkeletonRows rows={4} label="Loading login" />
    );
  }

  return (
    <>
      <header className="flex min-h-16 flex-wrap items-center justify-between gap-4 py-4">
        <div className="flex min-w-0 items-center gap-3">
          <SiteAvatar host={item.host} className="size-10 text-h3" />
          <div className="min-w-0">
            <h1 className="truncate text-h1">{item.host}</h1>
            <p className="truncate text-small text-text-muted">{item.origin}</p>
          </div>
        </div>
        <div className="flex gap-2">
          <Link
            to={`/passwords/${id}/edit`}
            className="inline-flex h-10 items-center gap-2 rounded-sm border border-border-strong bg-surface-raised px-4 text-body font-semibold text-text hover:bg-surface-2"
          >
            <Pencil aria-hidden="true" className="size-4" strokeWidth={1.75} />
            Edit
          </Link>
          <Button
            variant="danger-ghost"
            iconLeft={<Trash2 aria-hidden="true" className="size-4" strokeWidth={1.75} />}
            onClick={() => {
              setConfirmDelete(true);
            }}
          >
            Delete
          </Button>
        </div>
      </header>
      {error !== null && <Alert variant="danger">{error}</Alert>}
      <Tabs
        label="Login views"
        value={tab}
        onChange={setTab}
        tabs={[
          { id: 'encrypted', label: 'Encrypted (as stored on server)' },
          { id: 'decrypted', label: 'Decrypted' },
        ]}
        className="max-w-3xl"
      >
        {tab === 'decrypted' ? (
          <dl className="pt-2">
            <Row label="Website">
              <span className="truncate">{item.url}</span>
            </Row>
            <Row label="Username">
              <span className="truncate">{item.username || '(no username)'}</span>
              {item.username !== '' && (
                <CopyButton
                  label="Copy username"
                  getText={() => item.username}
                  onCopied={() => {
                    toast.show({ message: 'Username copied' });
                  }}
                />
              )}
            </Row>
            <Row label="Password">
              <span
                aria-label={password === null ? 'Password hidden' : 'Password'}
                className="truncate font-mono text-mono"
              >
                {password ?? '••••••••'}
              </span>
              <Button
                size="sm"
                variant="ghost"
                iconLeft={
                  password === null ? (
                    <Eye aria-hidden="true" className="size-4" strokeWidth={1.75} />
                  ) : (
                    <EyeOff aria-hidden="true" className="size-4" strokeWidth={1.75} />
                  )
                }
                onClick={() => void toggleShow()}
              >
                {password === null ? 'Show' : 'Hide'}
              </Button>
              <CopyButton
                label="Copy password"
                getText={async () => {
                  const pw = password ?? (await reveal());
                  await copySecret(pw);
                  toast.show({ message: COPIED_TOAST.password });
                  return pw;
                }}
              />
            </Row>
            <Row label="Created">{shortDate(item.createdAt)}</Row>
            <Row label="Updated">{shortDate(item.updatedAt)}</Row>
          </dl>
        ) : encrypted === null ? (
          <SkeletonRows rows={3} label="Loading ciphertext" />
        ) : (
          <div className="flex flex-col gap-6 pt-4">
            {FIELDS.map((f) => (
              <section
                key={f.key}
                aria-label={`${f.label} ciphertext`}
                className="flex flex-col gap-3"
              >
                <h2 className="text-h3">{f.label}</h2>
                {/* D-25: IV stays in the DTO/DB for decryption; only ciphertext is shown. */}
                <CipherBlock label="Ciphertext + tag (Base64)" value={encrypted[f.key].ct} />
              </section>
            ))}
            <p className="text-small text-text-muted">{ENCRYPTED_FOOTNOTE}</p>
          </div>
        )}
      </Tabs>
      <ConfirmDialog
        open={confirmDelete}
        title={`Delete login for ${item.host} (${item.username || 'no username'})?`}
        confirmLabel="Delete"
        danger
        busy={deleting}
        onConfirm={() => void remove()}
        onCancel={() => {
          setConfirmDelete(false);
        }}
      >
        This can&apos;t be undone.
      </ConfirmDialog>
    </>
  );
}
