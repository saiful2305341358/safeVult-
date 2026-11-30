/**
 * Background wiring (TRD §5.4, §6). `startBackground` registers every listener synchronously,
 * in one turn of the event loop, so Chrome delivers the event that woke the service worker.
 * Module-level variables are caches only; state lives in chrome.storage.
 */
import { browser } from 'wxt/browser';
import { createMessageListener, createRouter, type Handlers } from './router.js';

export interface BackgroundOptions {
  handlers?: Handlers;
}

export function startBackground({ handlers = {} }: BackgroundOptions = {}): void {
  const route = createRouter({
    handlers,
    runtimeId: browser.runtime.id,
    extensionBaseUrl: browser.runtime.getURL('/'),
  });
  browser.runtime.onMessage.addListener(createMessageListener(route));
}
