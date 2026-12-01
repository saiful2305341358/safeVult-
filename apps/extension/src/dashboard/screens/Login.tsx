import { emailSchema, isAppError, VALIDATION_MESSAGES } from '@securevault/shared';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { send } from '../../lib/messaging.js';
import { Button, PasswordInput, TextInput } from '../../ui/components/index.js';
import { useSession } from '../session.js';
import { AuthForm, linkClass, standaloneLinkClass, ScreenTitle } from './auth-forms.js';
import { useSubmit } from './use-submit.js';

/** D4 Log in (AppFlow §5). */
export function Login() {
  const navigate = useNavigate();
  const { setState } = useSession();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const s = useSubmit();

  const submit = async (): Promise<void> => {
    const e: Record<string, string> = {};
    const em = emailSchema.safeParse(email);
    if (!em.success) e.email = VALIDATION_MESSAGES.email;
    if (password === '') e.password = 'Enter your account password.';
    setErrors(e);
    if (!em.success || Object.keys(e).length > 0) {
      s.fail(null);
      return;
    }
    await s.run(
      async () => {
        setState(await send('auth.login', { email: em.data, password }));
      },
      (err) => {
        // The background already requested a new code (AppFlow D4).
        if (isAppError(err) && err.code === 'EMAIL_NOT_VERIFIED') {
          void navigate(`/verify-email?email=${encodeURIComponent(em.data)}`);
          return true;
        }
        return false;
      },
    );
  };

  const err = { ...errors, ...s.serverFields };
  return (
    <>
      <ScreenTitle>Log in</ScreenTitle>
      <AuthForm label="Log in" error={s.error} failures={s.failures} onSubmit={() => void submit()}>
        <TextInput
          label="Email"
          type="email"
          autoComplete="email"
          spellCheck={false}
          value={email}
          error={err.email}
          onChange={(ev) => {
            setEmail(ev.target.value);
          }}
        />
        <PasswordInput
          label="Account password"
          autoComplete="current-password"
          value={password}
          error={err.password}
          onChange={(ev) => {
            setPassword(ev.target.value);
          }}
        />
        <Button type="submit" fullWidth loading={s.pending}>
          Log in
        </Button>
      </AuthForm>
      <div className="mt-6 flex flex-col items-center gap-2 text-body text-text-muted">
        <Link to="/forgot-password" className={standaloneLinkClass}>
          Forgot account password?
        </Link>
        <p>
          New to SecureVault?{' '}
          <Link to="/register" className={linkClass}>
            Create account
          </Link>
        </p>
      </div>
    </>
  );
}
