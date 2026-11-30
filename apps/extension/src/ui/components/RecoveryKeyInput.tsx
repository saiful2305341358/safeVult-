import type { ReactNode } from 'react';
import { Field, inputClass } from './Field.js';

/** Auto-uppercase and insert a dash every 4 characters (UI §6.2); max 39 chars incl. dashes. */
export function formatRecoveryKeyInput(raw: string): string {
  const compact = raw
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .slice(0, 32);
  return (compact.match(/.{1,4}/g) ?? []).join('-');
}

export interface RecoveryKeyInputProps {
  label: ReactNode;
  value: string;
  onChange: (value: string) => void;
  onBlur?: () => void;
  error?: string | null;
  helper?: ReactNode;
  disabled?: boolean;
}

export function RecoveryKeyInput({
  label,
  value,
  onChange,
  onBlur,
  error,
  helper,
  disabled,
}: RecoveryKeyInputProps) {
  return (
    <Field label={label} error={error} helper={helper}>
      {({ inputId, describedBy, invalid }) => (
        <input
          id={inputId}
          value={value}
          disabled={disabled}
          maxLength={39}
          spellCheck={false}
          autoCapitalize="characters"
          autoComplete="off"
          placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          onBlur={onBlur}
          onChange={(e) => {
            onChange(formatRecoveryKeyInput(e.target.value));
          }}
          className={inputClass(invalid, 'font-mono text-mono uppercase')}
        />
      )}
    </Field>
  );
}
