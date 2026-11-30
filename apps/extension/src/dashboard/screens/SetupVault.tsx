import { charCount, isAppError, LIMITS } from '@securevault/shared';
import { useState } from 'react';
import { useNavigate } from 'react-router';
import { send } from '../../lib/messaging.js';
import { Alert, Button, PasswordInput, StrengthMeter } from '../../ui/components/index.js';
import { useSession } from '../session.js';
import { AuthForm, ScreenTitle } from './auth-forms.js';
import { useSubmit } from './use-submit.js';

/** D7 Create Master Password (AppFlow §5). */
export function SetupVault() {
  const navigate = useNavigate();
  const { state, refresh } = useSession();
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const s = useSubmit();
  const longEnough = charCount(pw) >= LIMITS.masterPasswordMinChars;
  const matches = pw === confirm;
  const ready = longEnough && matches;

  const submit = async (): Promise<void> => {
    if (!ready) return;
    let recoveryKey = '';
    const ok = await s.run(
      async () => {
        recoveryKey = (await send('vault.setup', { masterPassword: pw })).recoveryKey;
      },
      (err) => {
        if (isAppError(err) && err.code === 'VAULT_EXISTS') {
          void refresh(); // guard → D9
          return true;
        }
        return false;
      },
    );
    // Recovery key travels only in in-memory router state (AppFlow D7).
    if (ok)
      void navigate('/recovery-key', { replace: true, state: { recoveryKey, from: 'setup' } });
  };

  return (
    <>
      <ScreenTitle>Create Master Password</ScreenTitle>
      <Alert variant="info" className="mb-4">
        Your Master Password encrypts your vault on this device. SecureVault can&apos;t see it or
        reset it.
      </Alert>
      <AuthForm
        label="Create Master Password"
        error={s.error}
        failures={s.failures}
        onSubmit={() => void submit()}
      >
        <PasswordInput
          label="Master Password"
          autoComplete="new-password"
          value={pw}
          helper="At least 12 characters."
          onChange={(e) => {
            setPw(e.target.value);
          }}
          below={<StrengthMeter password={pw} email={state?.email ?? undefined} />}
        />
        <PasswordInput
          label="Confirm Master Password"
          autoComplete="new-password"
          value={confirm}
          error={confirm !== '' && !matches ? "Passwords don't match." : null}
          onChange={(e) => {
            setConfirm(e.target.value);
          }}
        />
        <Button type="submit" fullWidth disabled={!ready} loading={s.pending}>
          {s.pending ? 'Creating your vault…' : 'Create vault'}
        </Button>
        {s.pending && (
          <p role="status" className="text-center text-small text-text-muted">
            Creating your vault…
          </p>
        )}
      </AuthForm>
    </>
  );
}
