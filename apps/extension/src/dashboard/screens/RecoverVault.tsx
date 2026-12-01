import { charCount, isAppError, LIMITS } from '@securevault/shared';
import { parseRecoveryKey } from '@securevault/crypto';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { send } from '../../lib/messaging.js';
import {
  Button,
  CodeInput,
  PasswordInput,
  RecoveryKeyInput,
  StrengthMeter,
  useToast,
} from '../../ui/components/index.js';
import { COPY, messageFor } from '../errors.js';
import { useSession } from '../session.js';
import { AuthForm, standaloneLinkClass, ScreenTitle } from './auth-forms.js';

type Step = 1 | 2 | 3;

/** True if the typed key has the right length and checksum (TRD §9.3) — checked locally. */
export function recoveryKeyLooksValid(key: string): boolean {
  try {
    parseRecoveryKey(key).fill(0);
    return true;
  } catch {
    return false;
  }
}

/** D10 Recover vault — 3-step stepper (AppFlow §5). */
export function RecoverVault() {
  const navigate = useNavigate();
  const toast = useToast();
  const { state, setState } = useSession();
  const [step, setStep] = useState<Step>(1);
  const [code, setCode] = useState('');
  const [key, setKey] = useState('');
  const [keyError, setKeyError] = useState<string | null>(null);
  const [pw, setPw] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const email = state?.email ?? '';

  const sendCode = async (): Promise<void> => {
    setPending(true);
    setError(null);
    try {
      await send('recovery.start');
      setCode('');
      setStep(2);
    } catch (err) {
      setError(messageFor(err));
    } finally {
      setPending(false);
    }
  };

  const checkKey = (): boolean => {
    const ok = recoveryKeyLooksValid(key);
    setKeyError(ok ? null : COPY.RECOVERY_KEY_TYPO);
    return ok;
  };

  const next = (): void => {
    setError(null);
    const keyOk = checkKey();
    if (!/^\d{6}$/.test(code)) {
      setError('Enter the 6-digit code.');
      return;
    }
    if (keyOk) setStep(3);
  };

  const ready = charCount(pw) >= LIMITS.masterPasswordMinChars && pw === confirm;

  const recover = async (): Promise<void> => {
    if (!ready) return;
    setPending(true);
    setError(null);
    try {
      setState(await send('recovery.complete', { code, recoveryKey: key, newMasterPassword: pw }));
      toast.show({ message: 'Vault recovered. Your new Master Password is active.' });
      void navigate('/', { replace: true });
    } catch (err) {
      const c = isAppError(err) ? err.code : 'INTERNAL_ERROR';
      setError(messageFor(err));
      if (
        c === 'RECOVERY_GRANT_EXPIRED' ||
        c === 'WRONG_RECOVERY_KEY' ||
        c === 'CODE_EXPIRED' ||
        c === 'CODE_ATTEMPTS_EXCEEDED'
      ) {
        // The emailed code is spent or unusable: start again with a new code.
        setStep(1);
      } else if (c === 'CODE_INVALID' || c === 'RECOVERY_KEY_TYPO') {
        setStep(2);
      }
    } finally {
      setPending(false);
    }
  };

  return (
    <>
      <ScreenTitle sub={`Step ${String(step)} of 3`}>Recover your vault</ScreenTitle>
      <ol aria-label="Progress" className="mb-6 flex gap-2">
        {[1, 2, 3].map((n) => (
          <li
            key={n}
            aria-current={n === step ? 'step' : undefined}
            className={`h-1 flex-1 rounded-full ${n <= step ? 'bg-primary' : 'bg-surface-2'}`}
          >
            <span className="sr-only">Step {n}</span>
          </li>
        ))}
      </ol>

      {step === 1 && (
        <AuthForm label="Email code" error={error} onSubmit={() => void sendCode()}>
          <p className="text-body text-text-muted">
            We&apos;ll email a code to {email}. You&apos;ll also need your Recovery Key.
          </p>
          <Button
            type="submit"
            fullWidth
            loading={pending}
            className="h-auto min-h-10 py-2 break-all whitespace-normal"
          >
            Send code to {email}
          </Button>
        </AuthForm>
      )}

      {step === 2 && (
        <AuthForm label="Code and Recovery Key" error={error} onSubmit={next}>
          <CodeInput label="Code" value={code} onChange={setCode} autoFocus />
          <RecoveryKeyInput
            label="Recovery Key"
            value={key}
            onChange={(v) => {
              setKey(v);
              if (keyError !== null) setKeyError(null);
            }}
            onBlur={() => {
              if (key !== '') checkKey();
            }}
            error={keyError}
          />
          <Button type="submit" fullWidth>
            Next
          </Button>
        </AuthForm>
      )}

      {step === 3 && (
        <AuthForm
          label="Choose a new Master Password"
          error={error}
          onSubmit={() => void recover()}
        >
          <PasswordInput
            label="New Master Password"
            autoComplete="new-password"
            value={pw}
            helper="At least 12 characters."
            onChange={(e) => {
              setPw(e.target.value);
            }}
            below={<StrengthMeter password={pw} email={email} />}
          />
          <PasswordInput
            label="Confirm Master Password"
            autoComplete="new-password"
            value={confirm}
            error={confirm !== '' && pw !== confirm ? "Passwords don't match." : null}
            onChange={(e) => {
              setConfirm(e.target.value);
            }}
          />
          <Button type="submit" fullWidth disabled={!ready} loading={pending}>
            Recover vault
          </Button>
        </AuthForm>
      )}

      <div className="mt-8 flex flex-col gap-2 border-t border-border pt-4 text-small text-text-muted">
        <p>
          Lost both your Master Password and Recovery Key? Your vault can&apos;t be decrypted by
          anyone, including us.
        </p>
        <Link to="/settings?delete=1" className={standaloneLinkClass}>
          Delete account and start over
        </Link>
        <Link to="/unlock" className={standaloneLinkClass}>
          Back to unlock
        </Link>
      </div>
    </>
  );
}
