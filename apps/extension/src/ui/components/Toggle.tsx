import { useId, type ReactNode } from 'react';
import { cn } from '../cn.js';

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  disabled?: boolean;
  className?: string;
}

/** 36×20 switch, label on the right (UI §6.4). */
export function Toggle({ checked, onChange, label, disabled, className }: ToggleProps) {
  const id = useId();
  return (
    <div className={cn('inline-flex items-center gap-2', className)}>
      <button
        id={id}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => {
          onChange(!checked);
        }}
        className={cn(
          'relative inline-flex h-5 w-9 shrink-0 items-center rounded-full border transition-colors duration-120 ease-standard',
          'disabled:cursor-not-allowed disabled:opacity-50',
          checked
            ? 'border-accent bg-accent'
            : 'border-border-strong bg-surface-2 hover:border-text-subtle',
        )}
      >
        <span
          aria-hidden="true"
          className={cn(
            'inline-block size-3.5 rounded-full shadow-sm transition-transform duration-120 ease-standard',
            checked ? 'translate-x-4.5 bg-on-accent' : 'translate-x-0.5 bg-text-subtle',
          )}
        />
      </button>
      <label htmlFor={id} className="cursor-pointer text-body text-text">
        {label}
      </label>
    </div>
  );
}
