import type { InputHTMLAttributes, ReactNode } from 'react';
import { Field, inputClass } from './Field.js';

export interface TextInputProps extends Omit<InputHTMLAttributes<HTMLInputElement>, 'id'> {
  label: ReactNode;
  helper?: ReactNode;
  error?: string | null;
  id?: string;
}

export function TextInput({ label, helper, error, id, className, ...rest }: TextInputProps) {
  return (
    <Field label={label} helper={helper} error={error} id={id} className={className}>
      {({ inputId, describedBy, invalid }) => (
        <input
          id={inputId}
          aria-invalid={invalid || undefined}
          aria-describedby={describedBy}
          className={inputClass(invalid)}
          {...rest}
        />
      )}
    </Field>
  );
}
