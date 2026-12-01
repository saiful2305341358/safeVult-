import type { ReactNode } from 'react';
import { cn } from '../cn.js';

export interface ToggleProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  disabled?: boolean;
  className?: string;
}

/**
 * 36×20 switch, label on the right (UI §6.4). One `<label>` wraps switch and text so they share a
 * single hit target at least 24 px tall (UI §9.7); a `<button>` is labelable, so clicking the text
 * toggles it and names it.
 */
export function Toggle({ checked, onChange, label, disabled, className }: ToggleProps) {
  return (
    <label className={cn('inline-flex min-h-[24px] cursor-pointer items-center gap-2', className)}>
      <button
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
      <span className="text-body text-text">{label}</span>
    </label>
  );
}
