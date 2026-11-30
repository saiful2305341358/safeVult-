import { useRef, type ClipboardEvent, type KeyboardEvent } from 'react';
import { cn } from '../cn.js';

export interface CodeInputProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  error?: string | null;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Id of an element describing the error, if rendered elsewhere. */
  describedBy?: string;
}

const LENGTH = 6;

/** 6 boxes (UI §6.2): numeric, auto-advance, backspace goes back, pasting 6 digits fills all. */
export function CodeInput({
  value,
  onChange,
  label,
  error,
  disabled,
  autoFocus,
  describedBy,
}: CodeInputProps) {
  const refs = useRef<(HTMLInputElement | null)[]>([]);
  const digits = Array.from({ length: LENGTH }, (_, i) => value[i] ?? '');
  const invalid = error !== undefined && error !== null && error !== '';

  const focus = (i: number): void => {
    refs.current[Math.max(0, Math.min(LENGTH - 1, i))]?.focus();
  };

  const setAt = (i: number, d: string): void => {
    const next = digits.slice();
    next[i] = d;
    onChange(next.join('').slice(0, LENGTH));
  };

  const onPaste = (e: ClipboardEvent<HTMLInputElement>): void => {
    const pasted = e.clipboardData.getData('text').replace(/\D/g, '').slice(0, LENGTH);
    if (pasted.length === 0) return;
    e.preventDefault();
    onChange(pasted);
    focus(pasted.length);
  };

  const onKeyDown = (i: number, e: KeyboardEvent<HTMLInputElement>): void => {
    if (e.key === 'Backspace' && digits[i] === '' && i > 0) {
      e.preventDefault();
      setAt(i - 1, '');
      focus(i - 1);
    } else if (e.key === 'ArrowLeft') {
      focus(i - 1);
    } else if (e.key === 'ArrowRight') {
      focus(i + 1);
    }
  };

  return (
    <fieldset className="flex flex-col gap-1.5" aria-describedby={describedBy}>
      <legend className="mb-1.5 text-body font-semibold text-text">{label}</legend>
      <div className="flex gap-2">
        {digits.map((d, i) => (
          <input
            // Fixed-length positional inputs: the index is the identity.
            key={i}
            ref={(el) => {
              refs.current[i] = el;
            }}
            value={d}
            disabled={disabled}
            autoFocus={autoFocus === true && i === 0}
            inputMode="numeric"
            autoComplete={i === 0 ? 'one-time-code' : 'off'}
            maxLength={1}
            aria-label={`Digit ${String(i + 1)} of ${String(LENGTH)}`}
            aria-invalid={invalid || undefined}
            onPaste={onPaste}
            onKeyDown={(e) => {
              onKeyDown(i, e);
            }}
            onChange={(e) => {
              const ch = e.target.value.replace(/\D/g, '').slice(-1);
              setAt(i, ch);
              if (ch !== '') focus(i + 1);
            }}
            className={cn(
              'h-12 w-11 rounded-sm border bg-bg text-center font-mono text-h2 text-text tabular-nums',
              'hover:border-text-subtle focus:border-primary disabled:bg-surface-2',
              invalid ? 'border-danger' : 'border-border-strong',
            )}
          />
        ))}
      </div>
    </fieldset>
  );
}
