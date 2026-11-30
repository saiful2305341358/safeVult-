import { Download } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useLocation, useNavigate } from 'react-router';
import { send } from '../../lib/messaging.js';
import { Alert, Button, Checkbox, useToast } from '../../ui/components/index.js';
import { COPIED_TOAST, copySecret } from '../clipboard.js';
import { messageFor } from '../errors.js';
import { useSession } from '../session.js';
import { ScreenTitle } from './auth-forms.js';

export const RECOVERY_FILE_NAME = 'securevault-recovery-key.txt';

/** Contents of the downloaded file (AppFlow D8: email + date + instructions). */
export function recoveryKeyFile(key: string, email: string, date: Date): string {
  const day = date.toISOString().slice(0, 10);
  return [
    'SecureVault Recovery Key',
    '',
    `Account: ${email}`,
    `Created: ${day}`,
    '',
    key,
    '',
    'Keep this key somewhere safe and offline, for example printed or in another password manager.',
    'You need it only if you forget your Master Password: open SecureVault, choose',
    '"Forgot Master Password?" on the unlock screen, and enter this key.',
    'SecureVault cannot recover this key or your Master Password for you.',
    '',
  ].join('\n');
}

interface KeyState {
  recoveryKey: string;
  from: 'setup' | 'regenerate';
}

/** D8 Save Recovery Key — one-time display (AppFlow §5). */
export function RecoveryKey() {
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();
  const { state } = useSession();
  const { recoveryKey, from } = location.state as KeyState; // guard guarantees presence
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Leaving without confirming → browser warning (AppFlow D8).
  useEffect(() => {
    if (saved) return;
    const warn = (e: BeforeUnloadEvent): void => {
      e.preventDefault();
    };
    window.addEventListener('beforeunload', warn);
    return () => {
      window.removeEventListener('beforeunload', warn);
    };
  }, [saved]);

  const download = (): void => {
    const blob = new Blob([recoveryKeyFile(recoveryKey, state?.email ?? '', new Date())], {
      type: 'text/plain',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = RECOVERY_FILE_NAME;
    a.click();
    URL.revokeObjectURL(url);
  };

  const finish = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await send('recovery.confirm');
      void navigate(from === 'regenerate' ? '/recovery' : '/', { replace: true });
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      <ScreenTitle sub="If you forget your Master Password, this key is the only way back into your vault. We show it once.">
        Save your Recovery Key
      </ScreenTitle>
      <div className="flex flex-col gap-4">
        {error !== null && <Alert variant="danger">{error}</Alert>}
        <div className="rounded-sm border border-border bg-surface-2 p-4">
          <p
            aria-label="Recovery Key"
            className="font-mono text-mono-lg break-all text-text select-all"
          >
            {recoveryKey}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() => {
              void copySecret(recoveryKey).then(() => {
                toast.show({ message: COPIED_TOAST.recoveryKey });
              });
            }}
          >
            Copy
          </Button>
          <Button
            variant="secondary"
            iconLeft={<Download aria-hidden="true" className="size-4" />}
            onClick={download}
          >
            Download .txt
          </Button>
        </div>
        <Checkbox
          checked={saved}
          onChange={setSaved}
          label="I saved my Recovery Key somewhere safe."
        />
        <Button fullWidth disabled={!saved} loading={busy} onClick={() => void finish()}>
          Continue
        </Button>
      </div>
    </>
  );
}
