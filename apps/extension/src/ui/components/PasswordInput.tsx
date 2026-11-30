import { Eye, EyeOff } from 'lucide-react';
import { useState, type InputHTMLAttributes, type ReactNode } from 'react';
import { Field, inputClass } from './Field.js';

export interface PasswordInputProps extends Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'id' | 'type' | 'autoComplete'
> {
  label: ReactNode;
  helper?: ReactNode;
  error?: string | null;
  id?: string;
  /** `new-password` on create forms, `current-password` on unlock/login (UI §6.2). */
  autoComplete: 'new-password' | 'current-password' | 'off';
  /** Extra content under the input (e.g. a strength meter). */
  below?: ReactNode;
}

export function PasswordInput({
  label,
  helper,
  error,
  id,
  className,
  autoComplete,
  below,
  ...rest
}: PasswordInputProps) {
  const [visible, setVisible] = useState(false);
  return (
    <Field label={label} helper={helper} error={error} id={id} className={className}>
      {({ inputId, describedBy, invalid }) => (
        <>
          <div className="relative">
            <input
              id={inputId}
              type={visible ? 'text' : 'password'}
              autoComplete={autoComplete}
              spellCheck={false}
              autoCapitalize="off"
              aria-invalid={invalid || undefined}
              aria-describedby={describedBy}
              className={inputClass(invalid, 'pr-10')}
              {...rest}
            />
            <button
              type="button"
              aria-label={visible ? 'Hide password' : 'Show password'}
              aria-pressed={visible}
              onClick={() => {
                setVisible((v) => !v);
              }}
              className="absolute top-1/2 right-1 flex size-8 -translate-y-1/2 items-center justify-center rounded-sm text-text-muted hover:bg-surface-2 hover:text-text"
            >
              {visible ? (
                <EyeOff aria-hidden="true" className="size-4" strokeWidth={1.75} />
              ) : (
                <Eye aria-hidden="true" className="size-4" strokeWidth={1.75} />
              )}
            </button>
          </div>
          {below}
        </>
      )}
    </Field>
  );
}
