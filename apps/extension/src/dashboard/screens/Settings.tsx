import {
  charCount,
  IDLE_TIMEOUT_OPTIONS_MIN,
  isAppError,
  LIMITS,
  type Settings as SettingsT,
} from '@securevault/shared';
import { Lock } from 'lucide-react';
import { useEffect, useState, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { send } from '../../lib/messaging.js';
import {
  Alert,
  Button,
  Card,
  Modal,
  PasswordInput,
  SegmentedControl,
  Skeleton,
  StrengthMeter,
  TextInput,
  Toggle,
  useToast,
  ConfirmDialog,
} from '../../ui/components/index.js';
import { applyTheme } from '../../ui/theme/theme.js';
import { COPY, messageFor } from '../errors.js';
import { PageHeader } from '../layouts/AppLayout.js';
import { PERMISSIONS } from '../permissions.js';
import { useSession } from '../session.js';

const IDLE_LABEL: Record<SettingsT['idleTimeoutMinutes'], string> = {
  5: '5 min',
  15: '15 min',
  30: '30 min',
  60: '60 min',
  0: 'Only when browser closes',
};

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Card>
      <section aria-label={title} className="flex flex-col gap-4">
        <h2 className="text-h2">{title}</h2>
        {children}
      </section>
    </Card>
  );
}

/** D18 Settings (AppFlow §5). Locked: only Appearance, Cookie tracking and Sign out. */
export function Settings() {
  const { state, setState, expectSignOut } = useSession();
  const toast = useToast();
  const [params, setParams] = useSearchParams();
  const [settings, setSettings] = useState<SettingsT | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [locking, setLocking] = useState(false);
  const [changeMp, setChangeMp] = useState(false);
  const [clearHistory, setClearHistory] = useState(false);
  const [clearing, setClearing] = useState(false);
  const [deleting, setDeleting] = useState(params.get('delete') === '1');
  const unlocked = state?.vault === 'unlocked';

  useEffect(() => {
    send('settings.get').then(setSettings, (err: unknown) => {
      setError(messageFor(err));
    });
  }, []);

  const update = async (patch: Partial<SettingsT>): Promise<void> => {
    try {
      const next = await send('settings.update', patch);
      setSettings(next);
      if (patch.theme !== undefined) applyTheme(next.theme);
    } catch (err) {
      toast.show({ kind: 'error', message: messageFor(err) });
    }
  };

  const setPaused = async (paused: boolean): Promise<void> => {
    try {
      setSettings(await send('tracking.setPaused', { paused }));
    } catch (err) {
      toast.show({ kind: 'error', message: messageFor(err) });
    }
  };

  const signOut = async (): Promise<void> => {
    expectSignOut();
    await send('auth.logout').catch(() => undefined);
  };

  return (
    <>
      <PageHeader title="Settings" />
      <div className="flex max-w-3xl flex-col gap-6 pb-8">
        {error !== null && <Alert variant="danger">{error}</Alert>}
        {!unlocked && (
          <Alert variant="info">
            Your vault is locked.{' '}
            <Link to="/unlock" className="font-semibold text-link hover:underline">
              Unlock
            </Link>{' '}
            to change security and account settings.
          </Alert>
        )}

        <Section title="Appearance">
          {settings === null ? (
            <Skeleton className="h-10 w-64" />
          ) : (
            <SegmentedControl
              label="Theme"
              value={settings.theme}
              onChange={(theme) => void update({ theme })}
              options={[
                { value: 'system', label: 'System' },
                { value: 'light', label: 'Light' },
                { value: 'dark', label: 'Dark' },
              ]}
            />
          )}
        </Section>

        {unlocked && (
          <Section title="Security">
            <div className="flex flex-col gap-2">
              <span className="text-body font-semibold text-text">Auto-lock after</span>
              {settings === null ? (
                <Skeleton className="h-10 w-96" />
              ) : (
                <SegmentedControl
                  label="Auto-lock after"
                  value={settings.idleTimeoutMinutes}
                  onChange={(m) => void update({ idleTimeoutMinutes: m })}
                  options={IDLE_TIMEOUT_OPTIONS_MIN.map((m) => ({
                    value: m,
                    label: IDLE_LABEL[m],
                  }))}
                />
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="secondary"
                loading={locking}
                iconLeft={<Lock aria-hidden="true" className="size-4" strokeWidth={1.75} />}
                onClick={() => {
                  setLocking(true);
                  void send('vault.lock')
                    .then(setState)
                    .finally(() => {
                      setLocking(false);
                    });
                }}
              >
                Lock now
              </Button>
              <Button
                variant="secondary"
                onClick={() => {
                  setChangeMp(true);
                }}
              >
                Change Master Password
              </Button>
            </div>
          </Section>
        )}

        <Section title="Cookie tracking">
          {settings === null ? (
            <Skeleton className="h-6 w-48" />
          ) : (
            <Toggle
              checked={settings.trackingPaused}
              onChange={(p) => void setPaused(p)}
              label="Pause tracking"
            />
          )}
          <p className="text-small text-text-muted">
            Delete history older than 30 days (automatic).
          </p>
          <div>
            <Button
              variant="danger-ghost"
              onClick={() => {
                setClearHistory(true);
              }}
            >
              Clear history now
            </Button>
          </div>
        </Section>

        <Section title="Account">
          {unlocked && <TextInput label="Email" value={state.email ?? ''} readOnly />}
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" onClick={() => void signOut()}>
              Sign out
            </Button>
            {(unlocked || deleting) && (
              <Button
                variant="danger"
                onClick={() => {
                  setDeleting(true);
                }}
              >
                Delete account
              </Button>
            )}
          </div>
        </Section>

        {unlocked && (
          <Section title="Permissions">
            <dl className="flex flex-col gap-3">
              {PERMISSIONS.map((p) => (
                <div
                  key={p.name}
                  className="grid grid-cols-1 gap-1 sm:grid-cols-[160px_1fr] sm:gap-4"
                >
                  <dt className="font-mono text-mono text-text">{p.name}</dt>
                  <dd className="text-body text-text-muted">{p.why.replaceAll('*', '')}</dd>
                </div>
              ))}
            </dl>
          </Section>
        )}
      </div>

      <ChangeMasterPasswordModal
        open={changeMp}
        email={state?.email ?? undefined}
        onClose={() => {
          setChangeMp(false);
        }}
        onDone={() => {
          setChangeMp(false);
          toast.show({ message: 'Master Password changed.' });
        }}
      />
      <ConfirmDialog
        open={clearHistory}
        title="Delete all browsing history recorded by SecureVault? This can't be undone."
        confirmLabel="Delete"
        danger
        busy={clearing}
        onConfirm={() => {
          setClearing(true);
          void send('history.clear')
            .then(() => {
              toast.show({ message: 'History cleared' });
            })
            .catch((err: unknown) => {
              toast.show({ kind: 'error', message: messageFor(err) });
            })
            .finally(() => {
              setClearing(false);
              setClearHistory(false);
            });
        }}
        onCancel={() => {
          setClearHistory(false);
        }}
      />
      <DeleteAccountModal
        open={deleting}
        onClose={() => {
          setDeleting(false);
          if (params.has('delete')) setParams({}, { replace: true });
        }}
        onDeleted={() => {
          expectSignOut();
          toast.show({ message: 'Account deleted' });
        }}
      />
    </>
  );
}

function ChangeMasterPasswordModal({
  open,
  email,
  onClose,
  onDone,
}: {
  open: boolean;
  email?: string;
  onClose: () => void;
  onDone: () => void;
}) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready =
    current !== '' && charCount(next) >= LIMITS.masterPasswordMinChars && next === confirm;

  useEffect(() => {
    if (!open) {
      setCurrent('');
      setNext('');
      setConfirm('');
      setError(null);
    }
  }, [open]);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      await send('vault.changeMasterPassword', {
        currentMasterPassword: current,
        newMasterPassword: next,
      });
      onDone();
    } catch (err) {
      setError(
        isAppError(err) && err.code === 'WRONG_MASTER_PASSWORD'
          ? COPY.WRONG_MASTER_PASSWORD
          : messageFor(err),
      );
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="Change Master Password"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button disabled={!ready} loading={busy} onClick={() => void submit()}>
            Change Master Password
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-text">
        {error !== null && <Alert variant="danger">{error}</Alert>}
        <PasswordInput
          label="Current Master Password"
          autoComplete="current-password"
          value={current}
          onChange={(e) => {
            setCurrent(e.target.value);
          }}
        />
        <PasswordInput
          label="New Master Password"
          autoComplete="new-password"
          helper="At least 12 characters."
          value={next}
          onChange={(e) => {
            setNext(e.target.value);
          }}
          below={<StrengthMeter password={next} email={email} />}
        />
        <PasswordInput
          label="Confirm new Master Password"
          autoComplete="new-password"
          value={confirm}
          error={confirm !== '' && confirm !== next ? "Passwords don't match." : null}
          onChange={(e) => {
            setConfirm(e.target.value);
          }}
        />
      </div>
    </Modal>
  );
}

function DeleteAccountModal({
  open,
  onClose,
  onDeleted,
}: {
  open: boolean;
  onClose: () => void;
  onDeleted: () => void;
}) {
  const [password, setPassword] = useState('');
  const [typed, setTyped] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const ready = password !== '' && typed === 'DELETE';

  useEffect(() => {
    if (!open) {
      setPassword('');
      setTyped('');
      setError(null);
    }
  }, [open]);

  const submit = async (): Promise<void> => {
    setBusy(true);
    setError(null);
    try {
      onDeleted(); // suppress the "session ended" toast before the broadcast arrives
      await send('auth.deleteAccount', { password });
    } catch (err) {
      setError(messageFor(err));
      setBusy(false);
    }
  };

  return (
    <Modal
      open={open}
      title="Delete account"
      onClose={onClose}
      busy={busy}
      footer={
        <>
          <Button variant="secondary" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button variant="danger" disabled={!ready} loading={busy} onClick={() => void submit()}>
            Delete account
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4 text-text">
        <p className="text-body text-text-muted">
          This permanently deletes your account and every saved login on the server. Cookie history
          on this device is kept.
        </p>
        {error !== null && <Alert variant="danger">{error}</Alert>}
        <PasswordInput
          label="Account password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
          }}
        />
        <TextInput
          label="Type DELETE to confirm"
          autoComplete="off"
          spellCheck={false}
          value={typed}
          onChange={(e) => {
            setTyped(e.target.value);
          }}
        />
      </div>
    </Modal>
  );
}
