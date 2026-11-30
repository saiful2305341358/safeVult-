/**
 * Background wiring (TRD §5.4, §6). `startBackground` registers every listener synchronously,
 * in one turn of the event loop, so Chrome delivers the event that woke the service worker.
 * Module-level variables are caches only; state lives in chrome.storage.
 */
import { browser } from 'wxt/browser';
import { apiBaseUrlFromEnv, createApiClient, type ApiClient } from './api-client.js';
import { authHandlers } from './auth-service.js';
import { createMessageListener, createRouter, type Handlers } from './router.js';
import { restrictSessionStorage } from './session-state.js';
import { getSettings, updateSettings } from './settings-store.js';

export interface BackgroundOptions {
  handlers?: Handlers;
}

/** Handlers owned by the core background modules (later steps add theirs). */
export function coreHandlers(
  api: ApiClient = createApiClient({ baseUrl: apiBaseUrlFromEnv() }),
): Handlers {
  return {
    ...authHandlers(api),
    'settings.get': () => getSettings(),
    'settings.update': (patch) => updateSettings(patch),
  };
}

export function startBackground({ handlers = coreHandlers() }: BackgroundOptions = {}): void {
  void restrictSessionStorage();
  const route = createRouter({
    handlers,
    runtimeId: browser.runtime.id,
    extensionBaseUrl: browser.runtime.getURL('/'),
  });
  browser.runtime.onMessage.addListener(createMessageListener(route));
}
