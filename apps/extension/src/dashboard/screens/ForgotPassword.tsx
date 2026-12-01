import { emailSchema, VALIDATION_MESSAGES } from '@securevault/shared';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { send } from '../../lib/messaging.js';
import { Button, TextInput } from '../../ui/components/index.js';
import { AuthForm, linkClass, ScreenTitle } from './auth-forms.js';
import { useSubmit } from './use-submit.js';

/** D5 Forgot account password: always continues to D6 (no enumeration, AppFlow §5). */
export function ForgotPassword() {
  const navigate = useNavigate();
  const [email, setEmail] = useState('');
  const [error, setFieldError] = useState<string | null>(null);
  const s = useSubmit();

  const submit = async (): Promise<void> => {
    const em = emailSchema.safeParse(email);
    if (!em.success) {
      setFieldError(VALIDATION_MESSAGES.email);
      s.fail(null);
      return;
    }
    setFieldError(null);
    const ok = await s.run(async () => {
      await send('auth.requestPasswordReset', { email: em.data });
    });
    if (ok) void navigate(`/reset-password?email=${encodeURIComponent(em.data)}`);
  };

  return (
    <>
      <ScreenTitle sub="We'll email you a code to reset your account password.">
        Forgot account password
      </ScreenTitle>
      <AuthForm
        label="Forgot account password"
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
          error={error}
          onChange={(ev) => {
            setEmail(ev.target.value);
          }}
        />
        <Button type="submit" fullWidth loading={s.pending}>
          Send code
        </Button>
      </AuthForm>
      <p className="mt-6 text-center">
        <Link to="/login" className={linkClass}>
          Back to log in
        </Link>
      </p>
    </>
  );
}
