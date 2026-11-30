import { accountPasswordSchema, VALIDATION_MESSAGES } from '@securevault/shared';
import { useState } from 'react';
import { Navigate, useNavigate, useSearchParams } from 'react-router';
import { send } from '../../lib/messaging.js';
import { Alert, Button, CodeInput, PasswordInput, useToast } from '../../ui/components/index.js';
import { AuthForm, ScreenTitle } from './auth-forms.js';
import { MISMATCH } from './Register.js';
import { useSubmit } from './use-submit.js';

/** D6 Reset account password (AppFlow §5). */
export function ResetPassword() {
  const [params] = useSearchParams();
  const email = params.get('email') ?? '';
  const navigate = useNavigate();
  const toast = useToast();
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const s = useSubmit();

  if (email === '') return <Navigate to="/forgot-password" replace />;

  const submit = async (): Promise<void> => {
    const e: Record<string, string> = {};
    if (!/^\d{6}$/.test(code)) e.code = 'Enter the 6-digit code.';
    if (!accountPasswordSchema.safeParse(password).success)
      e.newPassword = VALIDATION_MESSAGES.accountPassword;
    if (confirm !== password) e.confirm = MISMATCH;
    setErrors(e);
    if (Object.keys(e).length > 0) {
      s.fail(e.code ?? null);
      return;
    }
    const ok = await s.run(async () => {
      await send('auth.resetPassword', { email, code, newPassword: password });
    });
    if (ok) {
      toast.show({ message: 'Password reset. Please log in.' });
      void navigate('/login');
    }
  };

  const err = { ...errors, ...s.serverFields };
  return (
    <>
      <ScreenTitle sub={`Enter the code we sent to ${email}.`}>Reset account password</ScreenTitle>
      <Alert variant="info" className="mb-4">
        This resets your <strong>account</strong> password only. Your Master Password and saved
        logins are not affected.
      </Alert>
      <AuthForm
        label="Reset account password"
        error={s.error}
        failures={s.failures}
        onSubmit={() => void submit()}
      >
        <CodeInput label="Code" value={code} onChange={setCode} error={err.code} />
        <PasswordInput
          label="New password"
          autoComplete="new-password"
          value={password}
          error={err.newPassword}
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
          Reset password
        </Button>
      </AuthForm>
    </>
  );
}
