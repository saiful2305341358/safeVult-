import { accountPasswordSchema, emailSchema, VALIDATION_MESSAGES } from '@securevault/shared';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { send } from '../../lib/messaging.js';
import { Button, PasswordInput, TextInput } from '../../ui/components/index.js';
import { AuthForm, linkClass, ScreenTitle } from './auth-forms.js';
import { useSubmit } from './use-submit.js';

export const MISMATCH = "Passwords don't match.";

/** D2 Register (AppFlow §5). */
export function Register() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const s = useSubmit();

  const submit = async (): Promise<void> => {
    const e: Record<string, string> = {};
    const em = emailSchema.safeParse(email);
    if (!em.success) e.email = VALIDATION_MESSAGES.email;
    if (!accountPasswordSchema.safeParse(password).success)
      e.password = VALIDATION_MESSAGES.accountPassword;
    if (confirm !== password) e.confirm = MISMATCH;
    setErrors(e);
    if (Object.keys(e).length > 0 || !em.success) {
      s.fail(null);
      return;
    }
    const ok = await s.run(async () => {
      await send('auth.register', { email: em.data, password });
    });
    if (ok) void navigate(`/verify-email?email=${encodeURIComponent(em.data)}`);
  };

  const err = { ...errors, ...s.serverFields };
  return (
    <>
      <ScreenTitle>Create account</ScreenTitle>
      <AuthForm
        label="Create account"
        error={s.error}
        failures={s.failures}
        onSubmit={() => void submit()}
      >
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
          autoComplete="new-password"
          value={password}
          error={err.password}
          helper="8–64 characters."
          onChange={(ev) => {
            setPassword(ev.target.value);
          }}
        />
        <PasswordInput
          label="Confirm password"
          autoComplete="new-password"
          value={confirm}
          error={err.confirm}
          onChange={(ev) => {
            setConfirm(ev.target.value);
          }}
        />
        <Button type="submit" fullWidth loading={s.pending}>
          Create account
        </Button>
      </AuthForm>
      <p className="mt-6 text-center text-body text-text-muted">
        Already have an account?{' '}
        <Link to="/login" className={linkClass}>
          Log in
        </Link>
      </p>
    </>
  );
}
