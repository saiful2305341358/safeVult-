import type { CookieReport, RestrictedReport } from '@securevault/shared';
import { Cookie, ShieldOff } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { send } from '../lib/messaging.js';
import { Alert, Button, EmptyState, SkeletonRows } from '../ui/components/index.js';
import { CookieReportView } from './CookieReportView.js';

export const P1 = {
  restrictedTitle: "SecureVault can't read cookies on this page.",
  restrictedText: 'Chrome blocks extensions on internal pages like chrome:// and the Web Store.',
  noCookiesText: 'Some sites store data in other ways that cookies don’t show.',
  error: "Couldn't read cookies. Try reloading the page.",
  paused: "Tracking is paused — this site isn't being saved to History.",
} as const;

/** Show skeletons only if loading takes longer than this (AppFlow P1). */
export const LOADING_DELAY_MS = 100;
const OPENED_AT = performance.now();

type State =
  | { kind: 'loading' }
  | { kind: 'restricted' }
  | { kind: 'error' }
  | { kind: 'data'; report: CookieReport };

/** P1 — This site (AppFlow §4). */
export function ThisSite({ paused }: { paused: boolean }) {
  const [state, setState] = useState<State>({ kind: 'loading' });
  const [slow, setSlow] = useState(false);

  const load = useCallback(async () => {
    setState({ kind: 'loading' });
    setSlow(false);
    const timer = setTimeout(() => {
      setSlow(true);
    }, LOADING_DELAY_MS);
    try {
      const r: CookieReport | RestrictedReport = await send('cookies.getForActiveTab');
      setState('restricted' in r ? { kind: 'restricted' } : { kind: 'data', report: r });
      if (import.meta.env.DEV) {
        // Dev timing log (plan 3.21): popup open → cookie data rendered, target ≤ 300 ms.
        console.info(
          `[popup] cookie report ready in ${(performance.now() - OPENED_AT).toFixed(0)} ms`,
        );
      }
    } catch {
      setState({ kind: 'error' });
    } finally {
      clearTimeout(timer);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  if (state.kind === 'loading') {
    return slow ? (
      <SkeletonRows rows={3} label="Loading cookies" />
    ) : (
      <div aria-busy="true" className="min-h-30" />
    );
  }
  if (state.kind === 'restricted') {
    return (
      <EmptyState icon={ShieldOff} title={P1.restrictedTitle} description={P1.restrictedText} />
    );
  }
  if (state.kind === 'error') {
    return (
      <EmptyState
        icon={Cookie}
        title={P1.error}
        action={
          <Button variant="secondary" onClick={() => void load()}>
            Retry
          </Button>
        }
      />
    );
  }
  const { report } = state;
  return (
    <div className="flex flex-col gap-3">
      {paused && <Alert variant="warning">{P1.paused}</Alert>}
      {report.counts.total === 0 ? (
        <EmptyState
          icon={Cookie}
          title={
            <>
              No cookies found for <strong>{report.site}</strong>.
            </>
          }
          description={P1.noCookiesText}
        />
      ) : (
        <CookieReportView report={report} />
      )}
    </div>
  );
}
