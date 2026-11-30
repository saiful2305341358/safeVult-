/** `sv.settings.v1` (TRD §5.3): theme, auto-lock timeout, tracking pause. */
import {
  DEFAULT_IDLE_TIMEOUT_MIN,
  STORAGE_KEYS,
  settingsSchema,
  type Settings,
  type SettingsPatch,
} from '@securevault/shared';
import { browser } from 'wxt/browser';

export const DEFAULT_SETTINGS: Settings = {
  theme: 'system',
  idleTimeoutMinutes: DEFAULT_IDLE_TIMEOUT_MIN,
  trackingPaused: false,
};

const fieldSchemas = settingsSchema.shape;

/** Stored settings, field by field: a missing or invalid field falls back to its default. */
export async function getSettings(): Promise<Settings> {
  const key = STORAGE_KEYS.local.settings;
  const raw: unknown = (await browser.storage.local.get(key))[key];
  const stored = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  const pick = <K extends keyof Settings>(k: K): Settings[K] => {
    const parsed = fieldSchemas[k].safeParse(stored[k]);
    return parsed.success ? (parsed.data as Settings[K]) : DEFAULT_SETTINGS[k];
  };
  return {
    theme: pick('theme'),
    idleTimeoutMinutes: pick('idleTimeoutMinutes'),
    trackingPaused: pick('trackingPaused'),
  };
}

/** Merge a validated partial update and persist it. */
export async function updateSettings(patch: SettingsPatch): Promise<Settings> {
  const next = settingsSchema.parse({ ...(await getSettings()), ...patch });
  await browser.storage.local.set({ [STORAGE_KEYS.local.settings]: next });
  return next;
}
