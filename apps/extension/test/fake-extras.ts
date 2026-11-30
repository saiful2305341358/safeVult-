/**
 * Stand-ins for APIs @webext-core/fake-browser does not implement (build-prompt §4 Phase 3A):
 * `webRequest.onCompleted` (event with `trigger`) and `cookies.getAll` over an in-memory jar.
 */
import { fakeBrowser } from 'wxt/testing/fake-browser';
import type { Browser } from 'wxt/browser';

type Listener = (...args: never[]) => unknown;

export function fakeEvent() {
  const listeners: Listener[] = [];
  return {
    addListener: (l: Listener) => {
      listeners.push(l);
    },
    removeListener: (l: Listener) => {
      const i = listeners.indexOf(l);
      if (i >= 0) listeners.splice(i, 1);
    },
    hasListener: (l: Listener) => listeners.includes(l),
    hasListeners: () => listeners.length > 0,
    trigger: async (...args: unknown[]) =>
      Promise.all(listeners.map((l) => (l as (...a: unknown[]) => unknown)(...args))),
    reset: () => {
      listeners.length = 0;
    },
  };
}

export const cookieJar: Browser.cookies.Cookie[] = [];
export const getAllCalls: Browser.cookies.GetAllDetails[] = [];
/** When set, `getAll` with a `partitionKey` throws (older Chrome). */
export const cookieOptions = { partitionKeyThrows: false };

const webRequestCompleted = fakeEvent();

export function installFakeExtras(): void {
  const fb = fakeBrowser as unknown as Record<string, Record<string, unknown>>;
  fb.webRequest = { ...fb.webRequest, onCompleted: webRequestCompleted };
  fb.cookies = {
    ...fb.cookies,
    getAll: (details: Browser.cookies.GetAllDetails) => {
      getAllCalls.push(details);
      if (details.partitionKey !== undefined && cookieOptions.partitionKeyThrows) {
        return Promise.reject(new Error('partitionKey not supported'));
      }
      const domain = (details.domain ?? '').toLowerCase();
      return Promise.resolve(
        cookieJar.filter((c) => {
          const cd = c.domain.replace(/^\./, '').toLowerCase();
          const domainOk = domain === '' || cd === domain || cd.endsWith(`.${domain}`);
          const partOk =
            details.partitionKey === undefined
              ? c.partitionKey === undefined
              : c.partitionKey?.topLevelSite === details.partitionKey.topLevelSite;
          return domainOk && partOk;
        }),
      );
    },
  };
}

export function resetFakeExtras(): void {
  webRequestCompleted.reset();
  // fakeBrowser.reset() leaves webNavigation listeners in place; clear them between tests.
  for (const ev of Object.values(fakeBrowser.webNavigation)) {
    (ev as { removeAllListeners?: () => void }).removeAllListeners?.();
  }
  cookieJar.length = 0;
  getAllCalls.length = 0;
  cookieOptions.partitionKeyThrows = false;
}

export const webRequest = { onCompleted: webRequestCompleted };
