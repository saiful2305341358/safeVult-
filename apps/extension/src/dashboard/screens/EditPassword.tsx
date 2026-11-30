import type { VaultItemSummary } from '@securevault/shared';
import { useEffect, useState } from 'react';
import { useParams } from 'react-router';
import { send } from '../../lib/messaging.js';
import { Alert, SkeletonRows } from '../../ui/components/index.js';
import { messageFor } from '../errors.js';
import { PageHeader } from '../layouts/AppLayout.js';
import { GenerateButton } from './GeneratorModal.js';
import { PasswordForm } from './PasswordForm.js';
import { useItemNotFound } from './use-item-not-found.js';

/** D15 Edit password. */
export function EditPassword() {
  const { id = '' } = useParams();
  const [item, setItem] = useState<(VaultItemSummary & { password?: string }) | null>(null);
  const [error, setError] = useState<string | null>(null);
  const notFound = useItemNotFound();

  useEffect(() => {
    send('vault.getItem', { id, reveal: true }).then(setItem, (err: unknown) => {
      if (!notFound(err)) setError(messageFor(err));
    });
  }, [id, notFound]);

  return (
    <>
      <PageHeader title="Edit password" />
      {error !== null && <Alert variant="danger">{error}</Alert>}
      {item === null ? (
        <SkeletonRows rows={3} label="Loading login" />
      ) : (
        <PasswordForm
          initial={{ url: item.url, username: item.username, password: item.password ?? '' }}
          onSave={(v) => send('vault.update', { id, ...v })}
          passwordAction={(set) => <GenerateButton onUse={set} />}
        />
      )}
    </>
  );
}
