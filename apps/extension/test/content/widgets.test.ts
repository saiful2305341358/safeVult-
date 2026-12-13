// Plan step 3.25: C2 chooser + C3 locked hint + closed shadow root (AppFlow §6, UI §8).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { AppError, type MessageType } from '@securevault/shared';
import { browser } from 'wxt/browser';
import type { ContentScriptContext } from 'wxt/utils/content-script-context';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { startAutofill, type ContentSend } from '../../src/content/autofill.js';
import { UI_HOST_TAG, startContent } from '../../src/content/index.js';
import {
  BLUR_CLOSE_MS,
  CHOOSER_MIN_WIDTH,
  CHOOSER_TITLE,
  NO_USERNAME,
} from '../../src/content/ui/chooser.js';
import { LOCKED_HINT_LABEL, createWidgets, type Widgets } from '../../src/content/ui/widgets.js';
import { installLayoutShim, loadFixture } from './dom.js';

const A = '6f9619ff-8b86-4011-b42d-00c04fc964ff';
const B = '7f9619ff-8b86-4011-b42d-00c04fc964ff';
const C = '8f9619ff-8b86-4011-b42d-00c04fc964ff';
const ACCOUNTS = [
  { id: A, username: 'alice' },
  { id: B, username: 'bob' },
  { id: C, username: '' },
];

let ui: HTMLElement;
let widgets: Widgets;

const $ = (sel: string): HTMLInputElement => {
  const el = document.querySelector<HTMLInputElement>(sel);
  if (el === null) throw new Error(`missing ${sel}`);
  return el;
};
const chooser = () => ui.querySelector<HTMLElement>('[data-sv="chooser"]');
const rows = () => [...ui.querySelectorAll<HTMLElement>('[role="option"]')];
const active = () => rows().findIndex((r) => r.getAttribute('aria-selected') === 'true');
const key = (el: HTMLElement, k: string) => {
  const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true });
  el.dispatchEvent(e);
  return e;
};
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeAll(() => {
  installLayoutShim();
});

beforeEach(() => {
  loadFixture('login.html');
  ui = document.createElement('div');
  document.body.append(ui);
  widgets = createWidgets(ui);
});

afterEach(() => {
  widgets.destroy();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('C2 chooser', () => {
  function open(onPick = vi.fn()) {
    const field = $('#u');
    field.focus();
    widgets.showChooser(field, ACCOUNTS, onPick);
    return { field, onPick };
  }

  it('header + one row per username, "(no username)" for an empty one', () => {
    open();
    expect(chooser()).toHaveTextContent(CHOOSER_TITLE);
    expect(rows().map((r) => r.textContent)).toEqual(['alice', 'bob', NO_USERNAME]);
    expect(ui.querySelector('[role="listbox"]')).toHaveAccessibleName(CHOOSER_TITLE);
  });

  it('anchored 4 px below the field, at least 260 px wide', () => {
    open();
    const r = $('#u').getBoundingClientRect();
    expect(chooser()?.style.top).toBe(`${String(r.bottom + 4)}px`);
    expect(chooser()?.style.width).toBe(`${String(Math.max(r.width, CHOOSER_MIN_WIDTH))}px`);
  });

  it('↓/↑ move the active row and wrap; Enter fills the active account', () => {
    const { field, onPick } = open();
    expect(active()).toBe(-1);
    key(field, 'ArrowDown');
    expect(active()).toBe(0);
    key(field, 'ArrowDown');
    key(field, 'ArrowDown');
    expect(active()).toBe(2);
    key(field, 'ArrowDown');
    expect(active()).toBe(0);
    key(field, 'ArrowUp');
    expect(active()).toBe(2);
    key(field, 'ArrowUp');
    expect(active()).toBe(1);
    const enter = key(field, 'Enter');
    expect(enter.defaultPrevented).toBe(true);
    expect(onPick).toHaveBeenCalledWith(B);
    expect(chooser()).toBeNull();
  });

  it('Enter with nothing highlighted is left to the page (form submit not blocked)', () => {
    const { field, onPick } = open();
    expect(key(field, 'Enter').defaultPrevented).toBe(false);
    expect(onPick).not.toHaveBeenCalled();
    expect(chooser()).not.toBeNull();
  });

  it('other keys (typing) pass through to the page', () => {
    const { field } = open();
    expect(key(field, 'a').defaultPrevented).toBe(false);
  });

  it('Esc closes', () => {
    const { field } = open();
    expect(key(field, 'Escape').defaultPrevented).toBe(true);
    expect(chooser()).toBeNull();
  });

  it('click on a row fills that account; mousedown keeps focus in the page field', () => {
    const { onPick } = open();
    const row = rows()[2];
    if (row === undefined) throw new Error('row');
    const down = new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true });
    row.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(true);
    expect(chooser()).not.toBeNull();
    row.click();
    expect(onPick).toHaveBeenCalledWith(C);
    expect(chooser()).toBeNull();
  });

  it('outside click closes; a click in the field does not', () => {
    const { field } = open();
    field.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
    expect(chooser()).not.toBeNull();
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
    expect(chooser()).toBeNull();
  });

  it('blur > 200 ms closes; refocus within 200 ms keeps it open', () => {
    vi.useFakeTimers();
    const { field } = open();
    field.blur();
    vi.advanceTimersByTime(BLUR_CLOSE_MS - 50);
    field.focus();
    vi.advanceTimersByTime(BLUR_CLOSE_MS);
    expect(chooser()).not.toBeNull();
    field.blur();
    vi.advanceTimersByTime(BLUR_CLOSE_MS);
    expect(chooser()).toBeNull();
  });

  it('closing removes its listeners from the page field', () => {
    const { field } = open();
    key(field, 'Escape');
    expect(key(field, 'ArrowDown').defaultPrevented).toBe(false);
  });

  it('opening again for the same field keeps the current highlight', () => {
    const { field, onPick } = open();
    key(field, 'ArrowDown');
    widgets.showChooser(field, ACCOUNTS, onPick);
    expect(active()).toBe(0);
    expect(ui.querySelectorAll('[data-sv="chooser"]')).toHaveLength(1);
  });
});

describe('C2 chooser inside a CLOSED shadow root (as shipped)', () => {
  it('mousedown + click on a row picks it (outside-click detection sees only the host)', () => {
    const host = document.createElement('securevault-ui');
    document.body.append(host);
    const root = host.attachShadow({ mode: 'closed' });
    const container = document.createElement('div');
    root.append(container);
    const shadowWidgets = createWidgets(container);
    const onPick = vi.fn();
    const field = $('#u');
    field.focus();
    shadowWidgets.showChooser(field, ACCOUNTS, onPick);
    const row = root.querySelectorAll<HTMLElement>('[role="option"]')[1];
    if (row === undefined) throw new Error('no row');
    row.dispatchEvent(
      new MouseEvent('mousedown', { bubbles: true, cancelable: true, composed: true }),
    );
    expect(root.querySelector('[data-sv="chooser"]')).not.toBeNull();
    row.click();
    expect(onPick).toHaveBeenCalledWith(B);
    // A real outside click still closes it.
    shadowWidgets.showChooser(field, ACCOUNTS, onPick);
    document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, composed: true }));
    expect(root.querySelector('[data-sv="chooser"]')).toBeNull();
    shadowWidgets.destroy();
    host.remove();
  });
});

describe('orchestrated with the real widgets', () => {
  type Reply = (payload: unknown) => unknown;
  let replies: Partial<Record<MessageType, Reply>>;
  let calls: { type: MessageType; payload: unknown }[];
  const send = ((type: MessageType, payload?: unknown) => {
    calls.push({ type, payload });
    const r = replies[type];
    if (r === undefined) return Promise.reject(new AppError('NOT_FOUND', 'x'));
    return Promise.resolve(r(payload));
  }) as unknown as ContentSend;
  const sent = (type: MessageType) => calls.filter((c) => c.type === type).map((c) => c.payload);
  const https = { protocol: 'https:', hostname: 'a.example' };

  beforeEach(() => {
    calls = [];
    replies = {
      'autofill.query': () => ({ state: 'multiple', accounts: ACCOUNTS }),
      'autofill.fill': (p) => {
        const id = (p as { itemId: string }).itemId;
        const acct = ACCOUNTS.find((a) => a.id === id);
        return { username: acct?.username ?? '', password: `pw-${acct?.username ?? ''}` };
      },
      'ui.openDashboard': () => ({}),
    };
  });

  it('multiple: focus the field → chooser → ↓ ↓ Enter fills bob', async () => {
    const ctl = startAutofill({ doc: document, location: https, send, widgets });
    await ctl.scan();
    const field = $('#u');
    field.focus();
    field.dispatchEvent(new FocusEvent('focus'));
    expect(chooser()).not.toBeNull();
    key(field, 'ArrowDown');
    key(field, 'ArrowDown');
    key(field, 'Enter');
    await flush();
    expect(sent('autofill.fill')).toEqual([{ itemId: B }]);
    expect($('#u').value).toBe('bob');
    expect($('#p').value).toBe('pw-bob');
    expect(chooser()).toBeNull();
    ctl.stop();
  });

  it('locked: hint in the password field, once per page; click → #/unlock; × closes', async () => {
    vi.useFakeTimers();
    replies['autofill.query'] = () => ({ state: 'locked', accounts: [] });
    const ctl = startAutofill({ doc: document, location: https, send, widgets });
    await ctl.scan();
    const hint = () => ui.querySelector<HTMLElement>('[data-sv="locked-hint"]');
    expect(hint()).toHaveTextContent(LOCKED_HINT_LABEL);
    expect(ui.querySelectorAll('[data-sv="locked-hint"]')).toHaveLength(1);

    hint()?.querySelector<HTMLButtonElement>('.sv-pill__main')?.click();
    expect(sent('ui.openDashboard')).toEqual([{ route: '/unlock' }]);
    expect(hint()).toBeNull();

    // A new form on the same page: queried again, hint not shown a second time.
    $('#login').outerHTML =
      '<form id="l2"><input id="u2" autocomplete="username"><input id="p2" type="password"><button>Log in</button></form>';
    await vi.advanceTimersByTimeAsync(300);
    await flush();
    expect(sent('autofill.query')).toHaveLength(2);
    expect(hint()).toBeNull();
    ctl.stop();
  });

  it('locked hint × closes it without opening anything', async () => {
    replies['autofill.query'] = () => ({ state: 'locked', accounts: [] });
    const ctl = startAutofill({ doc: document, location: https, send, widgets });
    await ctl.scan();
    ui.querySelector<HTMLButtonElement>('[data-sv="locked-hint"] .sv-pill__close')?.click();
    expect(ui.querySelector('[data-sv="locked-hint"]')).toBeNull();
    expect(sent('ui.openDashboard')).toEqual([]);
    ctl.stop();
  });
});

describe('closed shadow root (startContent)', () => {
  const ctx = (): ContentScriptContext => {
    const listeners: (() => void)[] = [];
    return {
      options: {},
      onInvalidated: (cb: () => void) => {
        listeners.push(cb);
        return () => undefined;
      },
    } as unknown as ContentScriptContext;
  };

  it('mounts <securevault-ui> last in <body> with a closed shadow root; widgets live inside it', async () => {
    // The spy calls through; its result is the (closed) root the page can't see.
    const attach = vi.spyOn(Element.prototype, 'attachShadow');
    // `sendMessage` is typed `Promise<void>` in the fake; the router reply is what `send` parses.
    vi.spyOn(browser.runtime, 'sendMessage').mockResolvedValue({
      ok: true,
      data: { state: 'single', accounts: [{ id: A, username: 'alice' }] },
    } as never);
    const pageButton = document.querySelector('button');
    const before = pageButton === null ? '' : getComputedStyle(pageButton).cssText;
    const headStyles = document.head.querySelectorAll('style').length;

    await startContent(ctx());

    const host = document.body.lastElementChild;
    expect(host?.tagName.toLowerCase()).toBe(UI_HOST_TAG);
    expect(host?.shadowRoot).toBeNull(); // closed: the page can't reach in
    const result = attach.mock.results[0];
    if (result?.type !== 'return') throw new Error('no shadow root');
    const root = result.value;
    expect(root.mode).toBe('closed');
    // The chip is rendered inside the shadow root, not in the page DOM.
    expect(root.querySelector('[data-sv="fill-chip"]')).not.toBeNull();
    expect(document.querySelector('[data-sv]')).toBeNull();
    // Our CSS lives in the shadow root only; nothing added to the page's <head>.
    expect(root.querySelector('style')?.textContent).toContain('.sv-pill');
    expect(document.head.querySelectorAll('style')).toHaveLength(headStyles);
    if (pageButton !== null) expect(getComputedStyle(pageButton).cssText).toBe(before);
  });

  it('an http (non-localhost) page mounts nothing', async () => {
    const href = window.location.href;
    vi.spyOn(window, 'location', 'get').mockReturnValue({
      protocol: 'http:',
      hostname: 'a.example',
      href,
    } as Location);
    await startContent(ctx());
    expect(document.querySelector(UI_HOST_TAG)).toBeNull();
  });
});

describe('content.css tokens', () => {
  const css = readFileSync(join(import.meta.dirname, '../../src/content/ui/content.css'), 'utf8');
  const tokens = readFileSync(join(import.meta.dirname, '../../src/ui/theme/tokens.css'), 'utf8');
  const vars = (block: string): Map<string, string> =>
    new Map(
      [...block.matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1] ?? '', (m[2] ?? '').trim()]),
    );
  const section = (src: string, start: string, end: string): string =>
    src.slice(src.indexOf(start), src.indexOf(end, src.indexOf(start)));

  it('light and dark values equal the app tokens (no drift)', () => {
    const appLight = new Map([
      ...vars(section(tokens, '@theme {', '/* §2 typography */')),
      ...vars(section(tokens, '/* §4 elevation (light) */', '/* §1.2 dark theme */')),
      ...vars(section(tokens, '--radius-sm', '--shadow-sm')),
    ]);
    const appDark = vars(section(tokens, "[data-theme='dark'] {", 'color-scheme: dark'));
    const ourLight = vars(section(css, ':host {', '@media'));
    const ourDark = vars(section(css, '@media (prefers-color-scheme: dark)', '.sv-pill,'));
    // Font stacks: compared with the app's typography tokens (whitespace-insensitive).
    const norm = (v: string | undefined) => v?.replace(/\s+/g, ' ').toLowerCase();
    const appAll = vars(tokens);
    for (const [name, value] of ourLight) {
      const app = name.startsWith('--font-') ? appAll.get(name) : appLight.get(name);
      expect([name, norm(value)]).toEqual([name, norm(app)]);
    }
    for (const [name, value] of ourDark)
      expect([name, value.toLowerCase()]).toEqual([name, appDark.get(name)?.toLowerCase()]);
    expect(ourDark.size).toBeGreaterThan(5);
  });

  it('uses px, never rem (page root size is unknown)', () => {
    expect(css).not.toMatch(/\d(\.\d+)?rem\b/);
  });
});
