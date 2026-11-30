import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { Spinner } from '../ui/components/index.js';
import { resolveRedirect } from './routes.js';
import { useSession } from './session.js';

/** Runs on load and on every `session.changed` (AppFlow §3). */
export function Guard({ children }: { children: ReactNode }) {
  const { state } = useSession();
  const location = useLocation();
  if (state === null) {
    return (
      <div
        role="status"
        aria-busy="true"
        aria-label="Loading"
        className="flex min-h-screen items-center justify-center text-text-muted"
      >
        <Spinner />
      </div>
    );
  }
  const hasKey =
    typeof location.state === 'object' &&
    location.state !== null &&
    typeof (location.state as { recoveryKey?: unknown }).recoveryKey === 'string';
  const redirect = resolveRedirect(state, location.pathname, location.search, hasKey);
  if (redirect !== null) return <Navigate to={redirect.to} replace />;
  return <>{children}</>;
}
