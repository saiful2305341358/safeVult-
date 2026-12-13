// Plan steps 3.26 + 4.18 + 4.19: content capture triggers, form kind, success verification
// before the C4 banner (D-27), banner review (URL, [Show]), locked toast (TRD §10.5, AppFlow C4).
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
  FORM_GONE_STABLE_MS,
  SUCCESS_STABLE_MS,
  VERIFY_TIMEOUT_MS,
} from '../../src/content/capture-verify.js';
import {
  BANNER_AUTO_DISMISS_MS,
  HIDE_LABEL,
  LOCKED_TOAST,
  MASKED_PASSWORD,
  SAVED_CLOSE_MS,
  SAVED_LABEL,
  SHOW_LABEL,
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

/** jsdom pages live on http://localhost:3000 (vitest jsdom default URL). */
const PAGE_URL = `${location.origin}/login.html`;
const PROMPT = {
  kind: 'save',
  host: 'a.example',
  url: PAGE_URL,
  username: 'alice',
  formKind: 'login',
  verified: true,
} as const;

beforeEach(() => {
  clock = 1_000_000;
  calls = [];
  ctl = null;
  replies = {
    'capture.submitted': () => ({ prompt: 'save' }),
    'capture.getPending': () => PROMPT,
    'capture.outcome': (p) =>
      (p as { outcome: string }).outcome === 'success' ? { ...PROMPT, verified: true } : null,
    'capture.reveal': () => ({ password: 'pw-secret' }),
    'capture.decision': () => ({}),
  };
});

/** Let the verifier's MutationObserver + 250 ms poll run (fake timers). */
const settle = (ms: number) => vi.advanceTimersByTimeAsync(ms);
const outcomes = () => sent('capture.outcome');

afterEach(() => {
  ctl?.stop();
  vi.useRealTimers();
});

describe('readCredentials (form kind, D-27)', () => {
  it('login: username per §10.2 + the password', () => {
    page('login.html');
    type('#u', '  alice  ');
    type('#p', 'pw');
    expect(readCredentials($('#login') as unknown as HTMLElement)).toEqual({
      username: 'alice',
      password: 'pw',
      formKind: 'login',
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
      formKind: 'signup',
    });
  });

  it('change form: current password kept apart, new password, no username', () => {
    page('change-password.html');
    type('#cur', 'old-1');
    type('#new', 'new-2');
    type('#new2', 'new-2');
    expect(readCredentials($('#change') as unknown as HTMLElement)).toEqual({
      username: '',
      password: 'new-2',
      formKind: 'change',
      currentPassword: 'old-1',
    });
  });

  it('change form with an unrelated text field ("Full name") → no username (saved one is kept)', () => {
    page('change-password.html');
    $('#cur').insertAdjacentHTML('beforebegin', '<input id="fn" name="full_name" type="text">');
    type('#fn', 'Jane Doe');
    type('#cur', 'old-1');
    type('#new', 'new-2');
    type('#new2', 'new-2');
    expect(readCredentials($('#change') as unknown as HTMLElement)).toMatchObject({
      username: '',
      formKind: 'change',
    });
  });

  it('change form with a real username field (autocomplete=username) → that username', () => {
    page('change-password.html');
    $('#cur').insertAdjacentHTML(
      'beforebegin',
      '<input id="un" name="login" type="text" autocomplete="username">',
    );
    type('#un', 'alice2');
    type('#cur', 'old-1');
    type('#new', 'new-2');
    expect(readCredentials($('#change') as unknown as HTMLElement)).toMatchObject({
      username: 'alice2',
      formKind: 'change',
    });
  });

  it('three unlabeled password fields → change (current, new, confirm)', () => {
    page('signup.html');
    document
      .querySelector('#p1')
      ?.insertAdjacentHTML('beforebegin', '<input id="p0" type="password" name="pw_a">');
    type('#p0', 'old');
    type('#p1', 'n');
    type('#p2', 'n');
    expect(readCredentials(document.querySelector('form') as HTMLElement)).toMatchObject({
      formKind: 'change',
      currentPassword: 'old',
      password: 'n',
    });
  });

  it('new-password field without a username field (reset page) → change', () => {
    page('new-password.html');
    document.querySelector('#user')?.remove();
    type('#np', 'fresh');
    expect(readCredentials(document.querySelector('form') as HTMLElement)).toEqual({
      username: '',
      password: 'fresh',
      formKind: 'change',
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
      formKind: 'login',
    });
  });
});

describe('triggers (deduplicated within 1 s)', () => {
  const LOGIN = { username: 'alice', password: 'pw-1', formKind: 'login' };
  beforeEach(() => {
    page('login.html');
    type('#u', 'alice');
    type('#p', 'pw-1');
  });

  it('form submit → capture.submitted once', async () => {
    start();
    submitForm($('#login') as unknown as HTMLFormElement);
    await flush();
    expect(sent('capture.submitted')).toEqual([LOGIN]);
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
    expect(sent('capture.submitted')).toEqual([LOGIN]);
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

  it('HTML validation fails (browser blocks the submit) → nothing sent', async () => {
    page('register.html');
    type('#email', 'not-an-email');
    type('#np', 'longenough1');
    type('#np2', 'longenough1');
    start();
    document.querySelector<HTMLButtonElement>('#register button')?.click();
    $('#np').dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    await flush();
    expect(sent('capture.submitted')).toEqual([]);
    clock += DEDUPE_MS;
    type('#email', 'ok@example.com');
    document.querySelector<HTMLButtonElement>('#register button')?.click();
    await flush();
    expect(sent('capture.submitted')).toEqual([
      { username: 'ok@example.com', password: 'longenough1', formKind: 'signup' },
    ]);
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
      { username: 'alice@example.com', password: 'pw-2', formKind: 'login' },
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

describe('success verification on the same page (SPA, D-27)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  function register(email = 'new@example.com'): void {
    page('register.html');
    type('#email', email);
    type('#np', 'brand-new-pw');
    type('#np2', 'brand-new-pw');
    start();
    submitForm($('#register') as unknown as HTMLFormElement);
  }

  it('registration: success message appears → success → Save banner', async () => {
    register();
    await flush();
    expect(banner()).toBeNull(); // not before the page showed success
    $('#register').insertAdjacentHTML(
      'afterend',
      '<p role="status">Your account has been created.</p>',
    );
    await settle(SUCCESS_STABLE_MS + 250);
    expect(outcomes()).toEqual([{ outcome: 'success' }]);
    expect(banner()).not.toBeNull();
  });

  it('registration: form replaced by the app (no message) → success after 1.5 s steady', async () => {
    register();
    await flush();
    $('#register').remove();
    await settle(FORM_GONE_STABLE_MS - 250);
    expect(outcomes()).toEqual([]);
    await settle(500);
    expect(outcomes()).toEqual([{ outcome: 'success' }]);
  });

  it('"submitting…" spinner hides the form briefly, then an error → failure, no banner', async () => {
    register();
    await flush();
    $('#register').hidden = true;
    await settle(FORM_GONE_STABLE_MS - 500);
    $('#register').hidden = false;
    $('#register').insertAdjacentHTML(
      'beforeend',
      '<p class="form-error">That email is already registered.</p>',
    );
    await settle(500);
    expect(outcomes()).toEqual([{ outcome: 'failure' }]);
    expect(banner()).toBeNull();
  });

  it('registration rejected: new error message → failure, no banner', async () => {
    register('taken@example.com');
    await flush();
    $('#register').insertAdjacentHTML(
      'afterbegin',
      '<div role="alert">An account with this email already exists.</div>',
    );
    await settle(300);
    expect(outcomes()).toEqual([{ outcome: 'failure' }]);
    expect(banner()).toBeNull();
  });

  it('a field marked aria-invalid → failure', async () => {
    register();
    await flush();
    $('#np').setAttribute('aria-invalid', 'true');
    await settle(300);
    expect(outcomes()).toEqual([{ outcome: 'failure' }]);
  });

  it('an error message that was already on the page before the submit does not count', async () => {
    page('register.html');
    document.body.insertAdjacentHTML(
      'afterbegin',
      '<p class="error">Something failed earlier.</p>',
    );
    type('#email', 'new@example.com');
    type('#np', 'brand-new-pw');
    type('#np2', 'brand-new-pw');
    start();
    submitForm($('#register') as unknown as HTMLFormElement);
    await flush();
    $('#register').insertAdjacentHTML('afterend', '<p>Account created successfully.</p>');
    await settle(SUCCESS_STABLE_MS + 250);
    expect(outcomes()).toEqual([{ outcome: 'success' }]);
  });

  it('nothing happens (form stays, no message) → unknown after the timeout, no banner', async () => {
    register();
    await flush();
    await settle(VERIFY_TIMEOUT_MS - 250);
    expect(outcomes()).toEqual([]);
    await settle(500);
    expect(outcomes()).toEqual([{ outcome: 'unknown' }]);
    expect(banner()).toBeNull();
  });

  it('password change: "Password updated" while the form stays → success → Update banner', async () => {
    replies['capture.submitted'] = () => ({ prompt: 'update' });
    replies['capture.outcome'] = () => ({ ...PROMPT, kind: 'update', formKind: 'change' });
    page('change-password.html');
    type('#cur', 'old-1');
    type('#new', 'new-2');
    type('#new2', 'new-2');
    start();
    submitForm($('#change') as unknown as HTMLFormElement);
    await flush();
    expect(sent('capture.submitted')).toEqual([
      { username: '', password: 'new-2', formKind: 'change', currentPassword: 'old-1' },
    ]);
    $('#change').insertAdjacentHTML(
      'beforebegin',
      '<div class="flash">Your password has been changed.</div>',
    );
    await settle(SUCCESS_STABLE_MS + 250);
    expect(outcomes()).toEqual([{ outcome: 'success' }]);
    expect(banner()).toHaveTextContent('Update saved password for alice on a.example?');
  });

  it('password change rejected: "Current password is incorrect" → failure', async () => {
    replies['capture.submitted'] = () => ({ prompt: 'update' });
    page('change-password.html');
    type('#cur', 'wrong');
    type('#new', 'new-2');
    type('#new2', 'new-2');
    start();
    submitForm($('#change') as unknown as HTMLFormElement);
    await flush();
    $('#cur').insertAdjacentHTML(
      'afterend',
      '<span class="invalid-feedback">Current password is incorrect.</span>',
    );
    await settle(300);
    expect(outcomes()).toEqual([{ outcome: 'failure' }]);
    expect(banner()).toBeNull();
  });

  it('login: a welcome message while the login form is still shown is not proof', async () => {
    page('login.html');
    type('#u', 'alice');
    type('#p', 'pw');
    start();
    submitForm($('#login') as unknown as HTMLFormElement);
    await flush();
    $('#login').insertAdjacentHTML('beforebegin', '<p>Welcome back!</p>');
    await settle(VERIFY_TIMEOUT_MS + 250);
    expect(outcomes()).toEqual([{ outcome: 'unknown' }]);
  });

  it('ordinary login with the saved password (none) → no watching, no outcome, no banner', async () => {
    replies['capture.submitted'] = () => ({ prompt: 'none' });
    page('login.html');
    type('#u', 'alice');
    type('#p', 'pw');
    start();
    submitForm($('#login') as unknown as HTMLFormElement);
    await flush();
    $('#login').remove();
    await settle(VERIFY_TIMEOUT_MS + 250);
    expect(outcomes()).toEqual([]);
    expect(sent('capture.getPending')).toEqual([]);
    expect(banner()).toBeNull();
  });

  it('background has nothing verified (expired) → no banner', async () => {
    replies['capture.outcome'] = () => null;
    register();
    await flush();
    $('#register').remove();
    await settle(FORM_GONE_STABLE_MS + 250);
    expect(outcomes()).toEqual([{ outcome: 'success' }]);
    expect(banner()).toBeNull();
  });

  it('stop() (page gone) cancels the watch: no outcome is reported', async () => {
    register();
    await flush();
    ctl?.stop();
    ctl = null;
    $('#register').remove();
    await settle(VERIFY_TIMEOUT_MS + 250);
    expect(outcomes()).toEqual([]);
  });
});

describe('success verification after a navigation (D-27)', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    replies['capture.getPending'] = () => ({ ...PROMPT, formKind: 'signup', verified: false });
  });

  async function arrive(fixture: string, extra = ''): Promise<void> {
    page(fixture);
    document.body.insertAdjacentHTML('afterbegin', extra);
    start();
    const shown = ctl?.showPending();
    await settle(SUCCESS_STABLE_MS + 250);
    await shown;
  }

  it('a new page without the registration form → success → Save banner', async () => {
    replies['capture.outcome'] = () => ({ ...PROMPT, formKind: 'signup' });
    page('login.html');
    document.body.innerHTML = '<h1>Account created</h1><p>Welcome aboard.</p>';
    start();
    const shown = ctl?.showPending();
    await settle(SUCCESS_STABLE_MS + 250);
    await shown;
    expect(outcomes()).toEqual([{ outcome: 'success' }]);
    expect(banner()).toHaveTextContent('Save password for a.example?');
  });

  it('redirected to the login page with "Account created, please sign in" → success', async () => {
    await arrive('login.html', '<p class="notice">Account created. Please sign in.</p>');
    expect(outcomes()).toEqual([{ outcome: 'success' }]);
  });

  it('server re-rendered the registration form with an error → failure, no banner', async () => {
    await arrive('register.html', '<p class="error">That email is already registered.</p>');
    expect(outcomes()).toEqual([{ outcome: 'failure' }]);
    expect(banner()).toBeNull();
  });

  it('registration form back with only page copy like "Welcome to …" → still failure', async () => {
    await arrive('register.html', '<p>Welcome to Example — create your free account.</p>');
    expect(outcomes()).toEqual([{ outcome: 'failure' }]);
  });

  it('same registration form again, no message → failure', async () => {
    await arrive('register.html');
    expect(outcomes()).toEqual([{ outcome: 'failure' }]);
  });

  it('an error page (title / heading) → failure', async () => {
    page('login.html');
    document.title = '500 Internal Server Error';
    document.body.innerHTML = '<h1>Something went wrong</h1>';
    start();
    const shown = ctl?.showPending();
    await settle(SUCCESS_STABLE_MS + 250);
    await shown;
    expect(outcomes()).toEqual([{ outcome: 'failure' }]);
  });

  it('change: back on the change form with "Password updated" → success', async () => {
    replies['capture.getPending'] = () => ({ ...PROMPT, formKind: 'change', verified: false });
    await arrive('change-password.html', '<div role="status">Password updated.</div>');
    expect(outcomes()).toEqual([{ outcome: 'success' }]);
  });

  it('login failed: the login form is back with an error → failure', async () => {
    replies['capture.getPending'] = () => ({ ...PROMPT, verified: false });
    await arrive('login.html', '<p role="alert">Incorrect username or password.</p>');
    expect(outcomes()).toEqual([{ outcome: 'failure' }]);
  });

  it('already verified (e.g. second page after success) → banner without re-checking', async () => {
    replies['capture.getPending'] = () => PROMPT;
    page('login.html');
    start();
    await ctl?.showPending();
    expect(banner()).not.toBeNull();
    expect(outcomes()).toEqual([]);
  });

  it('no pending → nothing', async () => {
    replies['capture.getPending'] = () => null;
    page('login.html');
    start();
    await ctl?.showPending();
    expect(banner()).toBeNull();
    expect(outcomes()).toEqual([]);
  });
});

describe('C4 banner', () => {
  beforeEach(() => {
    page('login.html');
  });

  /** A verified prompt arrives (as after a successful submit + navigation). */
  async function show(prompt: Record<string, unknown> = PROMPT): Promise<void> {
    replies['capture.getPending'] = () => prompt;
    start();
    await ctl?.showPending();
  }

  it('save: title, URL, username, masked password — never the password itself', async () => {
    await show();
    expect(banner()).toHaveTextContent('Save password for a.example?');
    expect(banner()?.querySelector('strong')).toHaveTextContent('a.example');
    expect(banner()?.querySelector('[data-sv="banner-url"]')).toHaveTextContent(PAGE_URL);
    expect(banner()).toHaveTextContent('alice');
    expect(banner()).toHaveTextContent(MASKED_PASSWORD);
    expect(ui.innerHTML).not.toContain('pw-secret');
    expect(sent('capture.reveal')).toEqual([]);
    expect(bannerButton('Save')).toBeEnabled();
    // UI §9.8: dialog, announced politely without taking focus from the page.
    expect(banner()).toHaveAttribute('role', 'dialog');
    expect(banner()).toHaveAttribute('aria-live', 'polite');
  });

  it('[Show] fetches the password (busy meanwhile); [Hide] masks it again', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    replies['capture.reveal'] = () => new Promise((r) => (resolve = r));
    await show();
    const toggle = bannerButton('Show password');
    expect(toggle).toHaveTextContent(SHOW_LABEL);
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    toggle.click();
    expect(toggle).toBeDisabled();
    expect(toggle).toHaveAttribute('aria-busy', 'true');
    resolve({ password: 'pw-secret' });
    await flush();
    const pw = banner()?.querySelector('[data-sv="banner-password"]');
    expect(pw).toHaveTextContent('pw-secret');
    expect(toggle).toHaveTextContent(HIDE_LABEL);
    expect(toggle).toHaveAttribute('aria-pressed', 'true');
    expect(toggle).toHaveAccessibleName('Hide password');
    toggle.click();
    expect(pw).toHaveTextContent(MASKED_PASSWORD);
    expect(ui.innerHTML).not.toContain('pw-secret');
    expect(sent('capture.reveal')).toHaveLength(1);
  });

  it('captured on another origin (redirect after the submit) → no [Show]', async () => {
    await show({ ...PROMPT, url: 'https://accounts.other.example/register' });
    expect(banner()?.querySelector('.sv-banner__reveal')).toBeNull();
  });

  it('reveal refused (expired) → stays masked, [Show] goes away', async () => {
    replies['capture.reveal'] = () => {
      throw new AppError('NOT_FOUND', 'x');
    };
    await show();
    bannerButton('Show password').click();
    await flush();
    expect(banner()).toHaveTextContent(MASKED_PASSWORD);
    expect(banner()?.querySelector('.sv-banner__reveal')).toBeNull();
  });

  it('closing the banner drops a revealed password from the page', async () => {
    await show();
    bannerButton('Show password').click();
    await flush();
    expect(ui.innerHTML).toContain('pw-secret');
    bannerButton('Not now').click();
    expect(ui.innerHTML).not.toContain('pw-secret');
  });

  it('Save → capture.decision save, busy while pending, "Saved ✓" for 1.5 s then closes', async () => {
    vi.useFakeTimers();
    let resolve: (v: unknown) => void = () => undefined;
    replies['capture.decision'] = () => new Promise((r) => (resolve = r));
    await show();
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
    await show({ ...PROMPT, kind: 'update', formKind: 'change' });
    expect(banner()).toHaveTextContent('Update saved password for alice on a.example?');
    bannerButton('Update').click();
    await flush();
    expect(sent('capture.decision')).toEqual([{ action: 'update' }]);
  });

  it.each(['Not now', 'Close'])('%s → dismiss, banner closes', async (name) => {
    await show();
    bannerButton(name).click();
    await flush();
    expect(sent('capture.decision')).toEqual([{ action: 'dismiss' }]);
    expect(banner()).toBeNull();
  });

  it('auto-dismisses after 30 s without deciding (pending still expires in the background)', async () => {
    vi.useFakeTimers();
    await show();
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
    await show();
    bannerButton('Save').click();
    await flush();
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
    expect(outcomes()).toEqual([]);
  });
});
