// Plan step 3.24: content orchestration (TRD §10, AppFlow C1, D-20 user-initiated fill).
import type { MessageType } from '@securevault/shared';
import { AppError } from '@securevault/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MAX_FILLS,
  NO_FORMS_TIMEOUT_MS,
  isEligiblePage,
  startAutofill,
  type AutofillController,
  type ContentSend,
} from '../../src/content/autofill.js';
import { FILL_CHIP_LABEL, createWidgets, type Widgets } from '../../src/content/ui/widgets.js';
import { installLayoutShim, loadFixture } from './dom.js';

const A = '6f9619ff-8b86-4011-b42d-00c04fc964ff';
const B = '7f9619ff-8b86-4011-b42d-00c04fc964ff';
const HTTPS = { protocol: 'https:', hostname: 'a.example' };

type Reply = (payload: unknown) => unknown;
let replies: Partial<Record<MessageType, Reply>>;
let calls: { type: MessageType; payload: unknown }[];
const sendFn = vi.fn((type: MessageType, payload?: unknown) => {
  calls.push({ type, payload });
  const r = replies[type];
  if (r === undefined) return Promise.reject(new AppError('NOT_FOUND', 'x'));
  try {
    return Promise.resolve(r(payload));
  } catch (err) {
    return Promise.reject(err instanceof Error ? err : new Error(String(err)));
  }
});
const send = sendFn as unknown as ContentSend;
const sent = (type: MessageType) => calls.filter((c) => c.type === type).map((c) => c.payload);

let ui: HTMLElement;
let widgets: Widgets;
let ctl: AutofillController | null;

const single = () => ({ state: 'single', accounts: [{ id: A, username: 'alice' }] });
const fillsAlice = () => ({ username: 'alice', password: 'pw-alice' });
const $ = (sel: string): HTMLInputElement => {
  const el = document.querySelector<HTMLInputElement>(sel);
  if (el === null) throw new Error(`missing ${sel}`);
  return el;
};
const chip = () => ui.querySelector<HTMLElement>('[data-sv="fill-chip"]');
const chipButton = (): HTMLButtonElement => {
  const b = chip()?.querySelector<HTMLButtonElement>('.sv-pill__main');
  if (b === null || b === undefined) throw new Error('no chip');
  return b;
};
const closeButton = (): HTMLButtonElement => {
  const b = chip()?.querySelector<HTMLButtonElement>('.sv-pill__close');
  if (b === null || b === undefined) throw new Error('no chip');
  return b;
};
const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

function start(location = HTTPS, w: Widgets = widgets): AutofillController {
  ctl = startAutofill({ doc: document, location, send, widgets: w });
  return ctl;
}

beforeAll(() => {
  installLayoutShim();
});

beforeEach(() => {
  ui = document.createElement('div');
  replies = { 'autofill.query': single, 'autofill.fill': fillsAlice };
  calls = [];
  sendFn.mockClear();
  ctl = null;
});

afterEach(() => {
  ctl?.stop();
  ui.remove();
  vi.useRealTimers();
});

/** Fixture first, then the widget container (loadFixture replaces the whole document). */
function page(fixture: string): void {
  loadFixture(fixture);
  ui = document.createElement('div');
  ui.id = 'sv-ui';
  document.body.append(ui);
  widgets = createWidgets(ui);
}

describe('isEligiblePage', () => {
  it.each([
    ['https:', 'a.example', true],
    ['http:', 'localhost', true],
    ['http:', '127.0.0.1', true],
    ['http:', 'a.example', false],
    ['file:', '', false],
  ])('%s//%s → %s', (protocol, hostname, ok) => {
    expect(isEligiblePage({ protocol, hostname })).toBe(ok);
  });
});

describe('single match (D-20 user-initiated)', () => {
  it('chip appears on load; nothing is filled until it is clicked', async () => {
    page('login.html');
    await start().scan();
    expect(chip()).not.toBeNull();
    expect(chipButton()).toHaveAccessibleName(FILL_CHIP_LABEL);
    expect(sent('autofill.fill')).toEqual([]);
    expect($('#u').value).toBe('');
    expect($('#p').value).toBe('');

    chipButton().click();
    await flush();
    expect(sent('autofill.fill')).toEqual([{ itemId: A }]);
    expect($('#u').value).toBe('alice');
    expect($('#p').value).toBe('pw-alice');
    expect(chip()).toBeNull();
  });

  it('the chip never contains the password', async () => {
    page('login.html');
    await start().scan();
    chipButton().click();
    await flush();
    expect(ui.innerHTML).not.toContain('pw-alice');
  });

  it('delayed SPA render: chip appears after the form is inserted (300 ms debounce)', async () => {
    vi.useFakeTimers();
    page('spa-delayed.html');
    await start().scan();
    expect(sent('autofill.query')).toEqual([]);
    expect(chip()).toBeNull();
    $('#app').innerHTML =
      '<form id="login"><input id="u" name="user" autocomplete="username"><input id="p" type="password"><button type="submit">Sign in</button></form>';
    await vi.advanceTimersByTimeAsync(300);
    await flush();
    expect(sent('autofill.query')).toHaveLength(1);
    expect(chip()).not.toBeNull();
    expect($('#u').value).toBe('');
    chipButton().click();
    await flush();
    expect($('#u').value).toBe('alice');
  });

  it('pre-typed username is not overwritten; the empty password is still filled', async () => {
    page('login.html');
    $('#u').value = 'someone-else';
    await start().scan();
    chipButton().click();
    await flush();
    expect($('#u').value).toBe('someone-else');
    expect($('#p').value).toBe('pw-alice');
  });

  it('chip × hides it for this page: no re-show on later DOM changes', async () => {
    vi.useFakeTimers();
    page('login.html');
    await start().scan();
    closeButton().click();
    expect(chip()).toBeNull();
    // A new form appears (SPA): still no chip on this page.
    document.body.insertAdjacentHTML(
      'afterbegin',
      '<form id="f2"><input id="u2" autocomplete="username"><input id="p2" type="password"><button>Log in</button></form>',
    );
    $('#login').remove();
    await vi.advanceTimersByTimeAsync(300);
    await flush();
    expect(chip()).toBeNull();
    expect(sent('autofill.fill')).toEqual([]);
  });

  it('a field that became invisible before the click is not filled', async () => {
    page('login.html');
    await start().scan();
    $('#p').style.display = 'none';
    chipButton().click();
    await flush();
    expect($('#u').value).toBe('alice');
    expect($('#p').value).toBe('');
  });

  it('fill refused by the background (ORIGIN_MISMATCH) → silent, nothing filled', async () => {
    replies['autofill.fill'] = () => {
      throw new AppError('ORIGIN_MISMATCH', 'x');
    };
    page('login.html');
    await start().scan();
    chipButton().click();
    await flush();
    expect($('#u').value).toBe('');
    expect($('#p').value).toBe('');
  });

  it('same form re-detected on unrelated DOM changes → one query only', async () => {
    vi.useFakeTimers();
    page('login.html');
    await start().scan();
    document.body.append(document.createElement('div'));
    await vi.advanceTimersByTimeAsync(300);
    await flush();
    expect(sent('autofill.query')).toHaveLength(1);
  });
});

describe('what does nothing', () => {
  it('HTTP (non-localhost) page: no query, no chip, no observer', async () => {
    vi.useFakeTimers();
    page('login.html');
    await start({ protocol: 'http:', hostname: 'a.example' }).scan();
    document.body.append(document.createElement('div'));
    await vi.advanceTimersByTimeAsync(1000);
    expect(sendFn).not.toHaveBeenCalled();
    expect(chip()).toBeNull();
  });

  it('http://localhost works', async () => {
    page('login.html');
    await start({ protocol: 'http:', hostname: 'localhost' }).scan();
    expect(chip()).not.toBeNull();
  });

  it.each(['signup.html', 'new-password.html', 'zero-size.html'])(
    '%s: no fill chip for signup; zero-size password never targeted',
    async (fixture) => {
      page(fixture);
      replies['autofill.query'] = single;
      await start().scan();
      if (fixture === 'zero-size.html') {
        // Identifier step on the visible username only.
        chipButton().click();
        await flush();
        expect($('#u').value).toBe('alice');
        expect($('#p').value).toBe('');
      } else {
        expect(sent('autofill.query')).toEqual([]);
        expect(chip()).toBeNull();
      }
    },
  );

  it('none → nothing shown', async () => {
    replies['autofill.query'] = () => ({ state: 'none', accounts: [] });
    page('login.html');
    await start().scan();
    expect(chip()).toBeNull();
  });

  it('query failure (e.g. extension reloading) → nothing shown, no throw', async () => {
    replies['autofill.query'] = () => {
      throw new AppError('INTERNAL_ERROR', 'x');
    };
    page('login.html');
    await expect(start().scan()).resolves.toBeUndefined();
    expect(chip()).toBeNull();
  });
});

describe('identifier-first', () => {
  it('fills the username only', async () => {
    page('identifier-first.html');
    await start().scan();
    chipButton().click();
    await flush();
    expect($('#ident').value).toBe('alice');
  });
});

describe('multiple / locked hand-off to C2 / C3 widgets', () => {
  function spyWidgets() {
    const showChooser = vi.fn<NonNullable<Widgets['showChooser']>>();
    const showLockedHint = vi.fn<NonNullable<Widgets['showLockedHint']>>();
    const w: Widgets = {
      ...createWidgets(ui),
      showChooser,
      hideChooser: vi.fn(),
      showLockedHint,
      hideLockedHint: vi.fn(),
    };
    return { w, showChooser, showLockedHint };
  }

  it('multiple: chip click opens the chooser; picking fills that account', async () => {
    replies['autofill.query'] = () => ({
      state: 'multiple',
      accounts: [
        { id: A, username: 'alice' },
        { id: B, username: 'bob' },
      ],
    });
    replies['autofill.fill'] = (p) =>
      (p as { itemId: string }).itemId === B
        ? { username: 'bob', password: 'pw-bob' }
        : fillsAlice();
    page('login.html');
    const { w, showChooser } = spyWidgets();
    await start(HTTPS, w).scan();
    chipButton().click();
    expect(showChooser).toHaveBeenCalledTimes(1);
    expect(sent('autofill.fill')).toEqual([]);
    const call = showChooser.mock.calls[0];
    if (call === undefined) throw new Error('chooser not shown');
    const [field, accounts, onPick] = call;
    expect(field).toBe($('#u'));
    expect(accounts).toEqual([
      { id: A, username: 'alice' },
      { id: B, username: 'bob' },
    ]);
    onPick(B);
    await flush();
    expect($('#u').value).toBe('bob');
    expect($('#p').value).toBe('pw-bob');
  });

  it('focusing the username or password field opens the chooser (keyboard path)', async () => {
    page('login.html');
    const { w, showChooser } = spyWidgets();
    await start(HTTPS, w).scan();
    $('#p').dispatchEvent(new FocusEvent('focus'));
    expect(showChooser).toHaveBeenCalledTimes(1);
    expect(sent('autofill.fill')).toEqual([]);
  });

  it('locked: hint on the password field, once per page; click opens #/unlock', async () => {
    vi.useFakeTimers();
    replies['autofill.query'] = () => ({ state: 'locked', accounts: [] });
    replies['ui.openDashboard'] = () => ({});
    page('login.html');
    const { w, showLockedHint } = spyWidgets();
    await start(HTTPS, w).scan();
    expect(showLockedHint).toHaveBeenCalledTimes(1);
    const call = showLockedHint.mock.calls[0];
    if (call === undefined) throw new Error('hint not shown');
    const [field, handlers] = call;
    expect(field).toBe($('#p'));
    handlers.onActivate();
    expect(sent('ui.openDashboard')).toEqual([{ route: '/unlock' }]);
    // The form is replaced (SPA re-render) → queried again, but no second hint.
    $('#login').outerHTML =
      '<form id="login2"><input id="u2" autocomplete="username"><input id="p2" type="password"><button>Log in</button></form>';
    await vi.advanceTimersByTimeAsync(300);
    await flush();
    expect(sent('autofill.query')).toHaveLength(2);
    expect(showLockedHint).toHaveBeenCalledTimes(1);
  });
});

describe('observer lifetime (TRD §10.2)', () => {
  it(`stops observing after ${String(MAX_FILLS)} successful fills`, async () => {
    vi.useFakeTimers();
    page('login.html');
    await start().scan();
    for (let i = 0; i < MAX_FILLS; i++) {
      chipButton().click();
      await flush();
      // SPA: a fresh login form replaces the old one.
      document.body.innerHTML = `<form id="f${String(i)}"><input id="u" autocomplete="username"><input id="p" type="password"><button>Log in</button></form>`;
      document.body.append(ui);
      await vi.advanceTimersByTimeAsync(300);
      await flush();
    }
    // One query per form; the observer stopped right after the last fill.
    const queries = sent('autofill.query').length;
    expect(queries).toBe(MAX_FILLS);
    document.body.innerHTML =
      '<form><input id="u" autocomplete="username"><input id="p" type="password"><button>Log in</button></form>';
    document.body.append(ui);
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent('autofill.query')).toHaveLength(queries);
  });

  it('stops observing after 60 s with no forms', async () => {
    vi.useFakeTimers();
    page('spa-delayed.html');
    await start().scan();
    await vi.advanceTimersByTimeAsync(NO_FORMS_TIMEOUT_MS);
    $('#app').innerHTML =
      '<form><input id="u" autocomplete="username"><input id="p" type="password"><button>Log in</button></form>';
    await vi.advanceTimersByTimeAsync(1000);
    expect(sent('autofill.query')).toEqual([]);
  });

  it('keeps observing past 60 s once a form was found', async () => {
    vi.useFakeTimers();
    page('login.html');
    await start().scan();
    await vi.advanceTimersByTimeAsync(NO_FORMS_TIMEOUT_MS + 1000);
    $('#login').outerHTML =
      '<form id="x"><input id="u2" autocomplete="username"><input id="p2" type="password"><button>Log in</button></form>';
    await vi.advanceTimersByTimeAsync(300);
    await flush();
    expect(sent('autofill.query')).toHaveLength(2);
  });

  it('stop() removes widgets and ignores late replies', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    replies['autofill.query'] = () => new Promise((r) => (resolve = r));
    page('login.html');
    const c = start();
    const pending = c.scan();
    c.stop();
    resolve(single());
    await pending;
    expect(chip()).toBeNull();
  });
});

describe('fill chip widget', () => {
  it('is anchored inside the right edge of the field and follows scroll', async () => {
    page('login.html');
    await start().scan();
    const el = chip();
    expect(el?.style.top).toMatch(/^-?\d+px$/);
    expect(el?.style.right).toMatch(/^\d+px$/);
  });

  it('mousedown on the chip does not steal focus from the page field', async () => {
    page('login.html');
    await start().scan();
    const ev = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    chipButton().dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });
});
