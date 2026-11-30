import { CircleAlert } from 'lucide-react';
import { useId, type ReactNode } from 'react';
import { cn } from '../cn.js';

export interface FieldIds {
  inputId: string;
  describedBy: string | undefined;
  invalid: boolean;
}

export interface FieldProps {
  label: ReactNode;
  helper?: ReactNode;
  error?: string | null;
  id?: string;
  className?: string;
  children: (ids: FieldIds) => ReactNode;
}

/** Label above, helper/error below, linked via `aria-describedby` (UI §6.2, §9.3–9.4). */
export function Field({ label, helper, error, id, className, children }: FieldProps) {
  const auto = useId();
  const inputId = id ?? `f${auto}`;
  const helperId = `${inputId}-help`;
  const errorId = `${inputId}-err`;
  const hasError = error !== undefined && error !== null && error !== '';
  const describedBy =
    [hasError ? errorId : null, helper !== undefined ? helperId : null].filter(Boolean).join(' ') ||
    undefined;
  return (
    <div className={cn('flex flex-col gap-1.5', className)}>
      <label htmlFor={inputId} className="text-body font-semibold text-text">
        {label}
      </label>
      {children({ inputId, describedBy, invalid: hasError })}
      {hasError && (
        <p id={errorId} className="flex items-center gap-1 text-small text-danger">
          <CircleAlert aria-hidden="true" className="size-4 shrink-0" strokeWidth={1.75} />
          {error}
        </p>
      )}
      {helper !== undefined && (
        <p id={helperId} className="text-small text-text-subtle">
          {helper}
        </p>
      )}
    </div>
  );
}

/** Shared input look (UI §6.2): 40 px, radius-sm, border-strong; hover/focus/error/disabled/read-only. */
export const inputClass = (invalid: boolean, extra?: string): string =>
  cn(
    'h-10 w-full rounded-sm border bg-bg px-3 text-body text-text',
    'transition-colors duration-120 ease-standard',

    'disabled:cursor-not-allowed disabled:bg-surface-2 disabled:text-text-subtle',
    'read-only:bg-surface-2',
    // Invalid stays red even while focused (UI §6.2 error state); valid fields turn primary on focus.
    invalid
      ? 'border-danger text-danger hover:border-danger focus:border-danger'
      : 'border-border-strong hover:border-text-subtle focus:border-primary',
    extra,
  );
