/**
 * Background wiring (TRD §5.4, §6). `startBackground` registers every listener synchronously,
 * in one turn of the event loop, so Chrome delivers the event that woke the service worker.
 * Module-level variables are caches only; state lives in chrome.storage.
 */
import { ALARMS } from '@securevault/shared';
import { browser } from 'wxt/browser';
import { apiBaseUrlFromEnv, createApiClient, type ApiClient } from './api-client.js';
import { authHandlers } from './auth-service.js';
import { createMessageListener, createRouter, type Handlers } from './router.js';
import { restrictSessionStorage } from './session-state.js';
import { getSettings, updateSettings } from './settings-store.js';
import {
  createVaultSession,
  ensureVaultAlarms,
  type VaultSessionService,
} from './vault-session.js';

export interface Services {
  api: ApiClient;
  vault: VaultSessionService;
}

export function createServices(
  api: ApiClient = createApiClient({ baseUrl: apiBaseUrlFromEnv() }),
): Services {
  return { api, vault: createVaultSession(api) };
}

/** Message handlers for every background module wired so far. */
export function coreHandlers(services: Services = createServices()): Handlers {
  const { api, vault } = services;
  return {
    ...authHandlers(api),
    'settings.get': () => getSettings(),
    'settings.update': (patch) => updateSettings(patch),
    'vault.setup': ({ masterPassword }) => vault.setup(masterPassword),
    'vault.unlock': ({ masterPassword }) => vault.unlock(masterPassword),
    'vault.lock': () => vault.lock('manual'),
  };
}

export interface BackgroundOptions {
  services?: Services;
  handlers?: Handlers;
}

export function startBackground(options: BackgroundOptions = {}): Services {
  const services = options.services ?? createServices();
  const handlers = options.handlers ?? coreHandlers(services);
  const route = createRouter({
    handlers,
    runtimeId: browser.runtime.id,
    extensionBaseUrl: browser.runtime.getURL('/'),
  });
  // Listeners first, synchronously (TRD §5.4).
  browser.runtime.onMessage.addListener(createMessageListener(route));
  browser.alarms.onAlarm.addListener((alarm) => {
    if (alarm.name === ALARMS.idleCheck) void services.vault.checkIdle();
  });
  // Then async startup work.
  void restrictSessionStorage();
  void ensureVaultAlarms();
  return services;
}
