import { STORAGE_KEYS, settingsSchema } from '@securevault/shared';
import { useEffect } from 'react';
import { browser } from 'wxt/browser';
import { send } from '../lib/messaging.js';
import { applyTheme } from '../ui/theme/theme.js';

/**
 * Confirm the pre-painted theme from settings (UI §1.3) and follow later changes made in any
 * extension page (the settings record is shared via `storage.onChanged`).
 */
export function useSettingsTheme(): void {
  useEffect(() => {
    let stop = (): void => undefined;
    let cancelled = false;
    void send('settings.get')
      .then((s) => {
        if (!cancelled) stop = applyTheme(s.theme);
      })
      .catch(() => undefined);
    const onChanged = (changes: Record<string, { newValue?: unknown }>, area: string): void => {
      if (area !== 'local') return;
      const change = changes[STORAGE_KEYS.local.settings];
      const parsed = settingsSchema.safeParse(change?.newValue);
      if (!parsed.success) return;
      stop();
      stop = applyTheme(parsed.data.theme);
    };
    browser.storage.onChanged.addListener(onChanged);
    return () => {
      cancelled = true;
      stop();
      browser.storage.onChanged.removeListener(onChanged);
    };
  }, []);
}
