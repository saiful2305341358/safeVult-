import { isAppError, type VaultItemSummary } from '@securevault/shared';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router';
import { tryNormalizeUrl, INVALID_URL_MESSAGE } from '../../lib/url.js';
import { Alert, Button, PasswordInput, TextInput } from '../../ui/components/index.js';
import { COPY, fieldErrorsOf, messageFor } from '../errors.js';

export interface PasswordFormValues {
  url: string;
  username: string;
  password: string;
}

export interface PasswordFormProps {
  initial: PasswordFormValues;
  submitLabel?: string;
  /** Save; throw AppError on failure. `force` is set after "Save anyway". */
  onSave: (values: PasswordFormValues, force: boolean) => Promise<VaultItemSummary>;
  /** Extra button(s) next to the password field (D16 generator, step 3.15). */
  passwordAction?: (set: (pw: string) => void) => ReactNode;
}

/** D13 Add / D15 Edit form (AppFlow §5). */
export function PasswordForm({
  initial,
  submitLabel = 'Save',
  onSave,
  passwordAction,
}: PasswordFormProps) {
  const navigate = useNavigate();
  const [v, setV] = useState(initial);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<ReactNode>(null);
  const [duplicateOf, setDuplicateOf] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const preview = tryNormalizeUrl(v.url);

  const save = async (force: boolean): Promise<void> => {
    const e: Record<string, string> = {};
    if (v.url.trim() === '' || preview === null) e.url = INVALID_URL_MESSAGE;
    if (v.password === '') e.password = 'Enter a password.';
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    setPending(true);
    setError(null);
    setDuplicateOf(null);
    try {
      const saved = await onSave(v, force);
      void navigate(`/passwords/${saved.id}`, { replace: true });
    } catch (err) {
      const code = isAppError(err) ? err.code : 'INTERNAL_ERROR';
      if (code === 'DUPLICATE_ITEM') {
        const id = isAppError(err)
          ? (err.details as { itemId?: unknown } | undefined)?.itemId
          : undefined;
        setDuplicateOf(typeof id === 'string' ? id : '');
      } else if (code === 'VERSION_CONFLICT') {
        setError(
          <span className="flex flex-wrap items-center justify-between gap-2">
            {COPY.VERSION_CONFLICT}
            <Button size="sm" variant="secondary" onClick={() => void navigate(0)}>
              Reload
            </Button>
          </span>,
        );
      } else {
        const fields = fieldErrorsOf(err);
        if (Object.keys(fields).length > 0) setErrors(fields);
        else setError(messageFor(err));
      }
    } finally {
      setPending(false);
    }
  };

  const set = (k: keyof PasswordFormValues) => (e: { target: { value: string } }) => {
    setV((cur) => ({ ...cur, [k]: e.target.value }));
  };

  return (
    <form
      noValidate
      aria-label="Login details"
      className="flex max-w-xl flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save(false);
      }}
    >
      {error !== null && <Alert variant="danger">{error}</Alert>}
      {duplicateOf !== null && (
        <Alert variant="warning" title={COPY.DUPLICATE_ITEM}>
          <div className="mt-2 flex flex-wrap gap-2">
            {duplicateOf !== '' && (
              <Link
                to={`/passwords/${duplicateOf}`}
                className="inline-flex h-8 items-center rounded-sm border border-border-strong bg-surface-raised px-3 text-body font-semibold text-text hover:bg-surface-2"
              >
                Open existing
              </Link>
            )}
            <Button size="sm" loading={pending} onClick={() => void save(true)}>
              Save anyway
            </Button>
          </div>
        </Alert>
      )}
      <TextInput
        label="Website URL"
        placeholder="accounts.example.com"
        autoComplete="off"
        spellCheck={false}
        value={v.url}
        error={errors.url}
        onChange={set('url')}
        helper={
          preview !== null ? (
            <span>
              Will autofill on <strong className="text-text">{preview.origin}</strong>
            </span>
          ) : undefined
        }
      />
      <TextInput
        label="Username"
        autoComplete="off"
        spellCheck={false}
        value={v.username}
        error={errors.username}
        onChange={set('username')}
      />
      <div className="flex items-end gap-2">
        <PasswordInput
          className="flex-1"
          label="Password"
          autoComplete="new-password"
          value={v.password}
          error={errors.password}
          onChange={set('password')}
        />
        {passwordAction?.((pw) => {
          setV((cur) => ({ ...cur, password: pw }));
        })}
      </div>
      <div className="flex gap-2">
        <Button type="submit" loading={pending}>
          {submitLabel}
        </Button>
        <Button variant="secondary" onClick={() => void navigate(-1)}>
          Cancel
        </Button>
      </div>
    </form>
  );
}
