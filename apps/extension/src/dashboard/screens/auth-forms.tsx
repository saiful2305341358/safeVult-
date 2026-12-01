/** Small helpers shared by the auth screens (D1–D10). */
import { useEffect, useRef, type ReactNode } from 'react';
import { Alert } from '../../ui/components/index.js';

export function ScreenTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-col gap-2">
      <h1 className="text-h1 text-text">{children}</h1>
      {sub !== undefined && <p className="text-body text-text-muted">{sub}</p>}
    </div>
  );
}

/** Form wrapper: Enter submits, top-level error alert, focus moves to the first invalid field (UI §9.4). */
export function AuthForm({
  onSubmit,
  error,
  children,
  label,
  failures = 0,
}: {
  onSubmit: () => void;
  error: string | null;
  children: ReactNode;
  label: string;
  /** Bump after each failed submit: focus then moves to the first invalid field. */
  failures?: number;
}) {
  const ref = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (failures > 0) ref.current?.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus();
  }, [failures]);
  return (
    <form
      ref={ref}
      aria-label={label}
      noValidate
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit();
      }}
    >
      {error !== null && <Alert variant="danger">{error}</Alert>}
      {children}
    </form>
  );
}

export const linkClass = 'font-semibold text-link hover:underline';
/** A link or link-styled button on its own line: ≥ 24 px tall hit target (UI §9.7). */
export const standaloneLinkClass = `${linkClass} inline-flex min-h-[24px] items-center`;
