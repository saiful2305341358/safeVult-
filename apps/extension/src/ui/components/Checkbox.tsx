import { Check } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { cn } from '../cn.js';

export interface CheckboxProps {
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  disabled?: boolean;
}

/** 16 px checkbox, radius 4 px, checked = primary + white check (UI §6.4). */
export function Checkbox({ checked, onChange, label, disabled }: CheckboxProps) {
  const id = useId();
  return (
    <div className="inline-flex items-start gap-2">
      <span className="relative mt-0.5 inline-flex size-4 shrink-0">
        <input
          id={id}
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
      <label htmlFor={id} className="cursor-pointer text-body text-text">
        {label}
      </label>
    </div>
  );
}
