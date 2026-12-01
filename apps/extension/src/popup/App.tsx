import type { SessionState, Settings } from '@securevault/shared';
import { useEffect, useState } from 'react';
import { browser } from 'wxt/browser';
import { onSessionChanged, send } from '../lib/messaging.js';
import { STATE_HOME, viewOf } from '../dashboard/routes.js';
import { useSettingsTheme } from '../dashboard/use-settings-theme.js';
import {
  BrandMark,
  Button,
  Tabs,
  ToastProvider,
  Toggle,
  VaultChip,
  type VaultChipState,
} from '../ui/components/index.js';
import { History } from './History.js';
import { ThisSite } from './ThisSite.js';

export function chipState(s: SessionState | null): VaultChipState {
  if (s === null || s.auth === 'signed_out') return 'signed_out';
  return s.vault === 'unlocked' ? 'unlocked' : 'locked';
}

/** P0 — popup shell (AppFlow §4). 380 × 560, header / tabs / body / footer. */
export function PopupApp() {
  useSettingsTheme();
  const [session, setSession] = useState<SessionState | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [tab, setTab] = useState<'site' | 'history'>('site');
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    void send('session.getState').then(setSession, () => undefined);
    void send('settings.get').then(setSettings, () => undefined);
    return onSessionChanged(setSession);
  }, []);

  const openDashboard = async (): Promise<void> => {
    setOpening(true);
    const route = session === null ? '/' : STATE_HOME[viewOf(session)];
    try {
      await send('ui.openDashboard', { route });
      window.close(); // popup closes (AppFlow P0)
    } finally {
      setOpening(false);
    }
  };

  const setPaused = async (paused: boolean): Promise<void> => {
    setSettings(await send('tracking.setPaused', { paused }));
  };
  const paused = settings?.trackingPaused === true;

  return (
    <ToastProvider placement="bottom-center">
      {/* Fixed 380 × 560 px (UI §3): px, not rem — the popup root is 14 px. */}
      <div className="flex h-[560px] w-[380px] flex-col bg-bg text-text">
        <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-border px-3">
          <BrandMark compact />
          <div className="flex min-w-0 items-center gap-2">
            <button
              type="button"
              aria-label={`Vault: ${chipState(session).replace('_', ' ')} — open dashboard`}
              onClick={() => void openDashboard()}
              className="inline-flex min-h-[24px] items-center rounded-full"
            >
              <VaultChip state={chipState(session)} />
            </button>
            <Button size="sm" loading={opening} onClick={() => void openDashboard()}>
              Open Password Manager
            </Button>
          </div>
        </header>
        <main className="min-h-0 flex-1">
          <Tabs
            label="Popup sections"
            value={tab}
            onChange={setTab}
            tabs={[
              { id: 'site', label: 'This site' },
              { id: 'history', label: 'History' },
            ]}
            className="flex h-full flex-col [&>[role=tablist]]:shrink-0 [&>[role=tablist]]:px-3 [&>[role=tabpanel]]:min-h-0 [&>[role=tabpanel]]:flex-1 [&>[role=tabpanel]]:overflow-y-auto [&>[role=tabpanel]]:p-3"
          >
            {tab === 'site' ? (
              <ThisSite paused={paused} />
            ) : (
              <History paused={paused} onResume={() => void setPaused(false)} />
            )}
          </Tabs>
        </main>
        <footer className="flex h-10 shrink-0 items-center justify-between border-t border-border px-3">
          {settings === null ? (
            <span />
          ) : (
            <Toggle
              checked={!paused}
              onChange={(on) => void setPaused(!on)}
              label={
                paused ? <span className="text-warning">Tracking paused</span> : 'Tracking: On'
              }
            />
          )}
          <span className="text-caption text-text-subtle">v{browserVersion()}</span>
        </footer>
      </div>
    </ToastProvider>
  );
}

function browserVersion(): string {
  return browser.runtime.getManifest().version;
}
