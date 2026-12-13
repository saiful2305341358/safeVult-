/**
 * Background wiring (TRD §5.4, §6). `startBackground` registers every listener synchronously,
 * in one turn of the event loop, so Chrome delivers the event that woke the service worker.
 * Module-level variables are caches only; state lives in chrome.storage.
 */
import { ALARMS } from '@securevault/shared';
import { browser } from 'wxt/browser';
import { apiBaseUrlFromEnv, createApiClient, type ApiClient } from './api-client.js';
import { authHandlers } from './auth-service.js';
import { autofillHandlers, createAutofillService } from './autofill-service.js';
import { captureHandlers, createCaptureService, type CaptureService } from './capture-service.js';
import { cookieHandlers } from './cookie-tracker/handlers.js';
import { pruneHistory } from './cookie-tracker/history-store.js';
import { createVisitRecorder } from './cookie-tracker/visit-recorder.js';
import { createMessageListener, createRouter, type Handlers } from './router.js';
import { createRecoveryService, type RecoveryService } from './recovery-service.js';
import { restrictStorageAccess } from './session-state.js';
import { uiHandlers } from './ui-service.js';
import { createVaultService, type VaultService } from './vault-service.js';
import { getSettings, updateSettings } from './settings-store.js';
import {
  createVaultSession,
  ensureVaultAlarms,
  type VaultSessionService,
} from './vault-session.js';

export interface Services {
  api: ApiClient;
  vault: VaultSessionService;
  items: VaultService;
  recovery: RecoveryService;
  capture: CaptureService;
}

export function createServices(
  api: ApiClient = createApiClient({ baseUrl: apiBaseUrlFromEnv() }),
): Services {
  const vault = createVaultSession(api);
  const items = createVaultService(api, vault);
  return {
    api,
    vault,
    items,
    recovery: createRecoveryService(api, vault, items),
    capture: createCaptureService(items),
  };
}

/** Message handlers for every background module wired so far. */
export function coreHandlers(services: Services = createServices()): Handlers {
  const { api, vault, items, recovery, capture } = services;
  return {
    ...authHandlers(api),
    ...cookieHandlers(),
    ...uiHandlers(),
    ...autofillHandlers(createAutofillService(items)),
    ...captureHandlers(capture),
    'settings.get': () => getSettings(),
    'settings.update': (patch) => updateSettings(patch),
    'vault.setup': ({ masterPassword }) => vault.setup(masterPassword),
    'vault.unlock': ({ masterPassword }) => vault.unlock(masterPassword),
    'vault.lock': () => vault.lock('manual'),
    'vault.changeMasterPassword': async (input) => {
      await recovery.changeMasterPassword(input);
      return {};
    },
    'recovery.start': async () => {
      await recovery.start();
      return {};
    },
    'recovery.complete': (input) => recovery.complete(input),
    'recovery.regenerate': () => recovery.regenerate(),
    'recovery.status': () => recovery.status(),
    'recovery.confirm': async () => {
      await recovery.confirm();
      return {};
    },
    'vault.list': async () => ({ items: await items.list() }),
    'vault.getItem': ({ id, reveal }) => items.getItem(id, reveal),
    'vault.getEncrypted': ({ id }) => items.getEncrypted(id),
    'vault.create': (input) => items.create(input),
    'vault.update': (input) => items.update(input),
    'vault.delete': async ({ id }) => {
      await items.remove(id);
      return {};
    },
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
    if (alarm.name === ALARMS.idleCheck) {
      void services.vault.checkIdle();
      // Captured passwords never outlive their window just because nothing else ran (D-27).
      void services.capture.purge();
    }
    if (alarm.name === ALARMS.historyPrune) void pruneHistory();
  });
  // Cookie tracker (TRD §11.2): observation only, nothing is blocked or modified.
  const recorder = createVisitRecorder();
  browser.webNavigation.onCommitted.addListener((d) => void recorder.onCommitted(d));
  browser.webNavigation.onCompleted.addListener((d) => {
    recorder.onNavigationCompleted(d);
  });
  browser.webRequest.onCompleted.addListener(
    (d) => {
      void recorder.onRequestCompleted(d);
    },
    { urls: ['<all_urls>'] },
  );
  browser.tabs.onRemoved.addListener((tabId) => {
    void recorder.onTabRemoved(tabId);
    void services.capture.forgetTab(tabId);
  });
  // Then async startup work.
  void restrictStorageAccess();
  void ensureVaultAlarms();
  // History prune: every 24 h and once at startup (TRD §5.4).
  void browser.alarms.create(ALARMS.historyPrune, { periodInMinutes: 24 * 60 });
  void pruneHistory();
  return services;
}
