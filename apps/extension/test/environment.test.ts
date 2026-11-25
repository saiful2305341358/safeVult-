// Guards the extension test environment (plan step 0.7): later steps rely on jsdom for
// content-script/UI tests and on WXT's fake browser for background tests (TRD §14).
import { browser } from 'wxt/browser';
import { fakeBrowser } from 'wxt/testing/fake-browser';
import { beforeEach, describe, expect, it } from 'vitest';

describe('extension test environment', () => {
  beforeEach(() => {
    fakeBrowser.reset();
  });

  it('runs in jsdom', () => {
    document.body.innerHTML = '<form><input type="password" /></form>';
    expect(document.querySelector('input[type=password]')).toBeInstanceOf(HTMLInputElement);
  });

  it('replaces the extension API with an in-memory fake browser', async () => {
    await browser.storage.local.set({ probe: 1 });
    expect(await fakeBrowser.storage.local.get('probe')).toEqual({ probe: 1 });
    fakeBrowser.reset();
    expect(await browser.storage.local.get('probe')).toEqual({});
  });
});
