import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { Spinner } from '../ui/components/index.js';
import { resolveRedirect } from './routes.js';
import { useSession } from './session.js';

/** Runs on load and on every `session.changed` (AppFlow §3). */
export function Guard({ children }: { children: ReactNode }) {
  const { state, recoveryKey, recoveryReturnTo } = useSession();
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
  const redirect = resolveRedirect(
    state,
    location.pathname,
    location.search,
    recoveryKey !== null,
    recoveryReturnTo,
  );
  if (redirect !== null) return <Navigate to={redirect.to} replace />;
  return <>{children}</>;
}
