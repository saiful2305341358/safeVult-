import { Check, LifeBuoy, TriangleAlert } from 'lucide-react';
import { useEffect, useState } from 'react';
import { shortDate } from '../../lib/format.js';
import { send } from '../../lib/messaging.js';
import { Alert, Button, Card, ConfirmDialog, Skeleton } from '../../ui/components/index.js';
import { messageFor } from '../errors.js';
import { PageHeader } from '../layouts/AppLayout.js';
import { useSession } from '../session.js';

/** D17 Recovery (AppFlow §5). Regenerate → D8 (from "regenerate") → back here. */
export function Recovery() {
  const { showRecoveryKey } = useSession();
  const [status, setStatus] = useState<{ createdAt: string; confirmed: boolean } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    send('recovery.status').then(setStatus, (err: unknown) => {
      setError(messageFor(err));
    });
  }, []);

  const regenerate = async (): Promise<void> => {
    setBusy(true);
    try {
      const { recoveryKey } = await send('recovery.regenerate');
      setConfirm(false);
      showRecoveryKey({ key: recoveryKey, from: 'regenerate' });
    } catch (err) {
      setError(messageFor(err));
      setConfirm(false);
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <PageHeader title="Recovery" />
      <div className="flex max-w-2xl flex-col gap-6">
        {error !== null && <Alert variant="danger">{error}</Alert>}
        <Card title="Recovery Key">
          {status === null ? (
            <Skeleton className="h-6 w-64" />
          ) : (
            <div className="flex flex-col gap-3">
              <p className="text-body text-text">
                Recovery Key created {shortDate(status.createdAt)}
              </p>
              {status.confirmed ? (
                <p className="inline-flex items-center gap-2 text-body text-success">
                  <Check aria-hidden="true" className="size-4" strokeWidth={2} /> Confirmed
                </p>
              ) : (
                <Alert variant="warning" title="Recovery Key not confirmed">
                  Generate a new key and save it somewhere safe.
                </Alert>
              )}
            </div>
          )}
          <Button
            className="mt-4"
            variant="secondary"
            onClick={() => {
              setConfirm(true);
            }}
          >
            Generate new Recovery Key
          </Button>
        </Card>
        <Card title="Forgot Master Password?">
          <div className="flex gap-3 text-body text-text-muted">
            <LifeBuoy aria-hidden="true" className="mt-0.5 size-5 shrink-0" strokeWidth={1.75} />
            <p className="max-w-prose">
              When your vault is locked, choose &ldquo;Forgot Master Password?&rdquo; on the unlock
              screen. We email you a code; with the code and your Recovery Key you set a new Master
              Password. Your saved logins stay intact.
            </p>
          </div>
        </Card>
      </div>
      <ConfirmDialog
        open={confirm}
        title="Generate a new Recovery Key?"
        confirmLabel="Generate new key"
        busy={busy}
        onConfirm={() => void regenerate()}
        onCancel={() => {
          setConfirm(false);
        }}
      >
        <span className="inline-flex items-start gap-2">
          <TriangleAlert
            aria-hidden="true"
            className="mt-0.5 size-4 shrink-0 text-warning"
            strokeWidth={1.75}
          />
          Your current Recovery Key will stop working.
        </span>
      </ConfirmDialog>
    </>
  );
}
