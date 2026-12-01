// Plan step 3.26: content capture triggers + C4 banner + locked toast (TRD §10.5, AppFlow C4).
import { AppError, type MessageType } from '@securevault/shared';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  DEDUPE_MS,
  readCredentials,
  startCapture,
  type CaptureController,
  type CaptureSend,
} from '../../src/content/capture.js';
import {
  BANNER_AUTO_DISMISS_MS,
  LOCKED_TOAST,
  MASKED_PASSWORD,
  SAVED_CLOSE_MS,
  SAVED_LABEL,
  createCaptureUi,
} from '../../src/content/ui/save-banner.js';
import { installLayoutShim, loadFixture } from './dom.js';

type Reply = (payload: unknown) => unknown;
let replies: Partial<Record<MessageType, Reply>>;
let calls: { type: MessageType; payload: unknown }[];
const send = ((type: MessageType, payload?: unknown) => {
  calls.push({ type, payload });
  const r = replies[type];
  if (r === undefined) return Promise.reject(new AppError('NOT_FOUND', 'x'));
  try {
    return Promise.resolve(r(payload));
  } catch (err) {
    return Promise.reject(err instanceof Error ? err : new Error(String(err)));
  }
}) as unknown as CaptureSend;
const sent = (type: MessageType) => calls.filter((c) => c.type === type).map((c) => c.payload);

let ui: HTMLElement;
let clock: number;
let ctl: CaptureController | null;

const $ = (sel: string): HTMLInputElement => {
  const el = document.querySelector<HTMLInputElement>(sel);
  if (el === null) throw new Error(`missing ${sel}`);
  return el;
};
const banner = () => ui.querySelector<HTMLElement>('[data-sv="save-banner"]');
const bannerButton = (name: string): HTMLButtonElement => {
  const b = [...(banner()?.querySelectorAll('button') ?? [])].find(
    (x) => x.textContent === name || x.getAttribute('aria-label') === name,
  );
  if (b === undefined) throw new Error(`no ${name}`);
  return b;
};
const flush = async () => {
  for (let i = 0; i < 8; i++) await Promise.resolve();
};

function page(fixture: string): void {
  loadFixture(fixture);
  ui = document.createElement('div');
  document.body.append(ui);
}
function start(): CaptureController {
  ctl = startCapture({ doc: document, send, ui: createCaptureUi(ui), now: () => clock });
  return ctl;
}
function type(sel: string, value: string): void {
  $(sel).value = value;
}
function submitForm(form: HTMLFormElement): void {
  form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
}

beforeAll(() => {
  installLayoutShim();
});

beforeEach(() => {
  clock = 1_000_000;
  calls = [];
  ctl = null;
  replies = {
    'capture.submitted': () => ({ prompt: 'save' }),
    'capture.getPending': () => ({ kind: 'save', host: 'a.example', username: 'alice' }),
    'capture.decision': () => ({}),
  };
});

afterEach(() => {
  ctl?.stop();
  vi.useRealTimers();
});

describe('readCredentials', () => {
  it('login: username per §10.2 + the password', () => {
    page('login.html');
    type('#u', '  alice  ');
    type('#p', 'pw');
    expect(readCredentials($('#login') as unknown as HTMLElement)).toEqual({
      username: 'alice',
      password: 'pw',
    });
  });

  it('signup: the last non-empty password', () => {
    page('signup.html');
    type('#email', 'new@example.com');
    type('#p1', 'first');
    type('#p2', 'second');
    expect(readCredentials(document.querySelector('form') as HTMLElement)).toEqual({
      username: 'new@example.com',
      password: 'second',
    });
  });

  it('empty password → null; hidden honeypot password is ignored', () => {
    page('honeypot.html');
    type('#u', 'alice');
    type('#trap', 'bot-filled');
    expect(readCredentials(document.querySelector('form') as HTMLElement)).toBeNull();
    type('#p', 'real');
    expect(readCredentials(document.querySelector('form') as HTMLElement)?.password).toBe('real');
  });

  it('password-only step → empty username', () => {
    page('identifier-password.html');
    type('#pw', 'pw');
    expect(readCredentials(document.querySelector('form') as HTMLElement)).toEqual({
      username: '',
      password: 'pw',
    });
  });
});

describe('triggers (deduplicated within 1 s)', () => {
  beforeEach(() => {
    page('login.html');
    type('#u', 'alice');
    type('#p', 'pw-1');
  });

  it('form submit → capture.submitted once', async () => {
    start();
    submitForm($('#login') as unknown as HTMLFormElement);
    await flush();
    expect(sent('capture.submitted')).toEqual([{ username: 'alice', password: 'pw-1' }]);
  });

  it('click on the submit button (+ the submit it causes) → one capture', async () => {
    start();
    document.querySelector<HTMLButtonElement>('#login button')?.click();
    submitForm($('#login') as unknown as HTMLFormElement);
    await flush();
    expect(sent('capture.submitted')).toHaveLength(1);
  });

  it('Enter in the password field → capture', async () => {
    start();
    $('#p').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    expect(sent('capture.submitted')).toEqual([{ username: 'alice', password: 'pw-1' }]);
  });

  it('other keys / Enter in the username field → nothing', async () => {
    start();
    $('#p').dispatchEvent(new KeyboardEvent('keydown', { key: 'a', bubbles: true }));
    $('#u').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    expect(sent('capture.submitted')).toEqual([]);
  });

  it('a second gesture within 1 s is ignored; after 1 s it counts again', async () => {
    start();
    submitForm($('#login') as unknown as HTMLFormElement);
    clock += DEDUPE_MS - 1;
    submitForm($('#login') as unknown as HTMLFormElement);
    clock += 1;
    submitForm($('#login') as unknown as HTMLFormElement);
    await flush();
    expect(sent('capture.submitted')).toHaveLength(2);
  });

  it('empty password → nothing sent', async () => {
    type('#p', '');
    start();
    submitForm($('#login') as unknown as HTMLFormElement);
    await flush();
    expect(sent('capture.submitted')).toEqual([]);
  });

  it('a form without a password field is ignored (search, newsletter)', async () => {
    document.body.insertAdjacentHTML('beforeend', '<form id="s"><input id="q" value="x"></form>');
    start();
    submitForm(document.querySelector<HTMLFormElement>('#s') as HTMLFormElement);
    await flush();
    expect(sent('capture.submitted')).toEqual([]);
  });
});

describe('login without <form>: button-like controls', () => {
  it('a "Sign in" role=button next to the fields → capture', async () => {
    page('login-no-form.html');
    type('#email', 'alice@example.com');
    type('#pw', 'pw-2');
    start();
    const btn = [...document.querySelectorAll<HTMLElement>('[role=button], button')].find((b) =>
      /sign ?in|log ?in/i.test(b.textContent),
    );
    if (btn === undefined) throw new Error('no button');
    btn.click();
    await flush();
    expect(sent('capture.submitted')).toEqual([
      { username: 'alice@example.com', password: 'pw-2' },
    ]);
  });

  it('a button with unrelated text ("Show password") does not capture', async () => {
    page('login-no-form.html');
    type('#pw', 'pw-2');
    document
      .querySelector('#container')
      ?.insertAdjacentHTML('beforeend', '<button type="button" id="show">Show password</button>');
    start();
    document.querySelector<HTMLButtonElement>('#show')?.click();
    await flush();
    expect(sent('capture.submitted')).toEqual([]);
  });
});

describe('C4 banner', () => {
  beforeEach(() => {
    page('login.html');
    type('#u', 'alice');
    type('#p', 'pw-secret');
  });

  async function submitAndShow() {
    start();
    submitForm($('#login') as unknown as HTMLFormElement);
    await flush();
  }

  it('save: title, username, masked password — never the password itself', async () => {
    await submitAndShow();
    expect(banner()).toHaveTextContent('Save password for a.example?');
    expect(banner()?.querySelector('strong')).toHaveTextContent('a.example');
    expect(banner()).toHaveTextContent('alice');
    expect(banner()).toHaveTextContent(MASKED_PASSWORD);
    expect(ui.innerHTML).not.toContain('pw-secret');
    expect(bannerButton('Save')).toBeEnabled();
    // UI §9.8: dialog, announced politely without taking focus from the page.
    expect(banner()).toHaveAttribute('role', 'dialog');
    expect(banner()).toHaveAttribute('aria-live', 'polite');
  });

  it('Save → capture.decision save, busy while pending, "Saved ✓" for 1.5 s then closes', async () => {
    vi.useFakeTimers();
    let resolve: (v: unknown) => void = () => undefined;
    replies['capture.decision'] = () => new Promise((r) => (resolve = r));
    await submitAndShow();
    const save = bannerButton('Save');
    save.click();
    expect(save).toBeDisabled();
    expect(save).toHaveAttribute('aria-busy', 'true');
    expect(bannerButton('Not now')).toBeDisabled();
    expect(sent('capture.decision')).toEqual([{ action: 'save' }]);
    resolve({});
    await flush();
    expect(banner()).toHaveTextContent(SAVED_LABEL);
    vi.advanceTimersByTime(SAVED_CLOSE_MS - 1);
    expect(banner()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(banner()).toBeNull();
  });

  it('update prompt → "Update saved password for {username} on {host}?" + [Update]', async () => {
    replies['capture.submitted'] = () => ({ prompt: 'update' });
    replies['capture.getPending'] = () => ({
      kind: 'update',
      host: 'a.example',
      username: 'alice',
    });
    await submitAndShow();
    expect(banner()).toHaveTextContent('Update saved password for alice on a.example?');
    bannerButton('Update').click();
    await flush();
    expect(sent('capture.decision')).toEqual([{ action: 'update' }]);
  });

  it.each(['Not now', 'Close'])('%s → dismiss, banner closes', async (name) => {
    await submitAndShow();
    bannerButton(name).click();
    await flush();
    expect(sent('capture.decision')).toEqual([{ action: 'dismiss' }]);
    expect(banner()).toBeNull();
  });

  it('auto-dismisses after 30 s without deciding (pending still expires in the background)', async () => {
    vi.useFakeTimers();
    await submitAndShow();
    vi.advanceTimersByTime(BANNER_AUTO_DISMISS_MS - 1);
    expect(banner()).not.toBeNull();
    vi.advanceTimersByTime(1);
    expect(banner()).toBeNull();
    expect(sent('capture.decision')).toEqual([]);
  });

  it('decision fails → banner closes, no "Saved ✓"', async () => {
    replies['capture.decision'] = () => {
      throw new AppError('VAULT_LOCKED', 'x');
    };
    await submitAndShow();
    bannerButton('Save').click();
    await flush();
    expect(banner()).toBeNull();
  });

  it('none → no banner, no getPending', async () => {
    replies['capture.submitted'] = () => ({ prompt: 'none' });
    await submitAndShow();
    expect(banner()).toBeNull();
    expect(sent('capture.getPending')).toEqual([]);
  });

  it('after a navigation: showPending() on the new page shows the banner', async () => {
    start();
    await ctl?.showPending();
    expect(banner()).toHaveTextContent('Save password for a.example?');
  });

  it('no pending → nothing', async () => {
    replies['capture.getPending'] = () => null;
    start();
    await ctl?.showPending();
    expect(banner()).toBeNull();
  });
});

describe('locked at submit time', () => {
  it('toast once per page; nothing else', async () => {
    replies['capture.submitted'] = () => ({ prompt: 'locked' });
    page('login.html');
    type('#u', 'alice');
    type('#p', 'pw');
    start();
    submitForm($('#login') as unknown as HTMLFormElement);
    await flush();
    const toasts = () => ui.querySelectorAll('[data-sv="locked-toast"]');
    expect(toasts()).toHaveLength(1);
    expect(toasts()[0]).toHaveTextContent(LOCKED_TOAST);
    expect(toasts()[0]).toHaveAttribute('role', 'status');
    expect(banner()).toBeNull();
    clock += 5000;
    ui.querySelector<HTMLButtonElement>('[data-sv="locked-toast"] button')?.click();
    submitForm($('#login') as unknown as HTMLFormElement);
    await flush();
    expect(sent('capture.submitted')).toHaveLength(2);
    expect(toasts()).toHaveLength(0);
  });
});
