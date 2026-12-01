import { Check } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../cn.js';

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  disabled?: boolean;
}

/**
 * 16 px checkbox, radius 4 px, checked = primary + white check (UI §6.4). Box and text share one
 * `<label>` hit target at least 24 px tall (UI §9.7).
 */
export function Checkbox({ checked, onChange, label, disabled }: CheckboxProps) {
  return (
    <label className="inline-flex min-h-[24px] cursor-pointer items-start gap-2 py-0.5">
      <span className="relative mt-0.5 inline-flex size-4 shrink-0">
        <input
          type="checkbox"
          checked={checked}
          disabled={disabled}
          onChange={(e) => {
            onChange(e.target.checked);
          }}
          className={cn(
            'peer size-4 cursor-pointer appearance-none rounded-[4px] border transition-colors duration-120',
            'disabled:cursor-not-allowed disabled:opacity-50',
            checked
              ? 'border-primary bg-primary'
              : 'border-border-strong bg-bg hover:border-text-subtle',
          )}
        />
        {checked && (
          <Check
            aria-hidden="true"
            strokeWidth={3}
            className="pointer-events-none absolute inset-0 m-auto size-3 text-on-primary"
          />
        )}
      </span>
      <span className="text-body text-text">{label}</span>
    </label>
  );
}
