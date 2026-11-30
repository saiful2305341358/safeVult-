// Plan step 3.22: form detector on fixture pages (TRD §10.1–10.2).
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  detectForms,
  detectLoginForm,
  isVisibleField,
  observeForms,
  type Detection,
} from '../../src/content/form-detector.js';
import { installLayoutShim, loadFixture } from './dom.js';

const $ = (sel: string): HTMLInputElement => {
  const el = document.querySelector<HTMLInputElement>(sel);
  if (el === null) throw new Error(`missing ${sel}`);
  return el;
};
const id = (el: Element | null | undefined): string | null =>
  el === null || el === undefined ? null : el.id;
function summary(d: Detection) {
  switch (d.kind) {
    case 'login':
      return {
        kind: d.kind,
        password: d.password.id,
        username: id(d.username),
        container: d.container.id,
      };
    case 'signup':
      return {
        kind: d.kind,
        passwords: d.passwords.map((p) => p.id),
        username: id(d.username),
        container: d.container.id,
      };
    case 'identifier':
      return { kind: d.kind, username: d.username.id, container: d.container.id };
    default:
      return { kind: 'none' };
  }
}

beforeAll(() => {
  installLayoutShim();
});

describe('fixtures', () => {
  it.each([
    ['login.html', { kind: 'login', password: 'p', username: 'u', container: 'login' }],
    [
      'login-no-form.html',
      { kind: 'login', password: 'pw', username: 'email', container: 'container' },
    ],
    [
      'signup.html',
      { kind: 'signup', passwords: ['p1', 'p2'], username: 'email', container: 'signup' },
    ],
    [
      'new-password.html',
      { kind: 'signup', passwords: ['np'], username: 'user', container: 'set' },
    ],
    ['identifier-first.html', { kind: 'identifier', username: 'ident', container: 'step1' }],
    [
      'identifier-password.html',
      { kind: 'login', password: 'pw', username: null, container: 'step2' },
    ],
    ['honeypot.html', { kind: 'login', password: 'p', username: 'u', container: 'login' }],
    // The 0×0 password is ignored; what remains is a username + submit, i.e. an identifier step
    // (real identifier pages also keep hidden password inputs). The trap field is never filled.
    ['zero-size.html', { kind: 'identifier', username: 'u', container: 'login' }],
    ['aria-hidden.html', { kind: 'none' }],
    ['spa-delayed.html', { kind: 'none' }],
  ])('%s', (file, expected) => {
    loadFixture(file);
    expect(summary(detectLoginForm(document))).toEqual(expected);
  });

  it('login without <form>: the newsletter field outside the container is not the username', () => {
    loadFixture('login-no-form.html');
    const d = detectLoginForm(document);
    expect(d.kind === 'login' && d.username?.id).toBe('email');
  });

  it('honeypot: the hidden password field is never chosen', () => {
    loadFixture('honeypot.html');
    expect(isVisibleField($('#trap'))).toBe(false);
    expect(detectForms(document).map(summary)).toEqual([
      { kind: 'login', password: 'p', username: 'u', container: 'login' },
    ]);
  });

  it('zero-size / aria-hidden fields are not visible', () => {
    loadFixture('zero-size.html');
    expect(isVisibleField($('#p'))).toBe(false);
    expect(isVisibleField($('#u'))).toBe(true);
    loadFixture('aria-hidden.html');
    expect(isVisibleField($('#p'))).toBe(false);
  });
});

describe('visibility rules (TRD §10.1)', () => {
  beforeEach(() => {
    document.body.innerHTML =
      '<form><input id="u"><input id="p" type="password"><button>Go</button></form>';
  });

  it.each([
    [
      'disabled',
      (p: HTMLInputElement) => {
        p.disabled = true;
      },
    ],
    [
      'readOnly',
      (p: HTMLInputElement) => {
        p.readOnly = true;
      },
    ],
    [
      'visibility:hidden',
      (p: HTMLInputElement) => {
        p.style.visibility = 'hidden';
      },
    ],
    [
      'opacity 0.05',
      (p: HTMLInputElement) => {
        p.style.opacity = '0.05';
      },
    ],
    [
      'hidden attribute on ancestor',
      (p: HTMLInputElement) => {
        p.closest('form')?.setAttribute('hidden', '');
      },
    ],
    [
      'display:none ancestor',
      (p: HTMLInputElement) => {
        const form = p.closest('form');
        if (form !== null) form.style.display = 'none';
      },
    ],
    [
      '3 px wide',
      (p: HTMLInputElement) => {
        p.style.width = '3px';
      },
    ],
    [
      'detached',
      (p: HTMLInputElement) => {
        p.remove();
      },
    ],
  ])('%s → invisible', (_label, mutate) => {
    const p = $('#p');
    mutate(p);
    expect(isVisibleField(p)).toBe(false);
  });

  it('opacity 0.1 and 4 px are still visible (boundaries)', () => {
    const p = $('#p');
    p.style.opacity = '0.1';
    p.style.width = '4px';
    p.style.height = '4px';
    expect(isVisibleField(p)).toBe(true);
  });
});

describe('username selection (TRD §10.2)', () => {
  it('autocomplete username/email wins over name hints and position', () => {
    document.body.innerHTML = `<form>
      <input id="search" name="q">
      <input id="login" name="login">
      <input id="ac" autocomplete="email">
      <input id="other" name="nickname">
      <input id="p" type="password"><button>Sign in</button></form>`;
    expect(summary(detectLoginForm(document))).toMatchObject({ username: 'ac' });
  });

  it('then name/id/placeholder/aria-label hints', () => {
    document.body.innerHTML = `<form><input id="q"><input id="x" aria-label="Phone number"><input id="y"><input id="p" type="password"><button>Go</button></form>`;
    expect(summary(detectLoginForm(document))).toMatchObject({ username: 'x' });
  });

  it('then the nearest preceding text field; fields after the password are ignored', () => {
    document.body.innerHTML = `<form><input id="a"><input id="b"><input id="p" type="password"><input id="after" autocomplete="username"><button>Go</button></form>`;
    expect(summary(detectLoginForm(document))).toMatchObject({ username: 'b' });
  });

  it('a password field with no container (no form, no submit control) is not a login form', () => {
    document.body.innerHTML = '<div><input id="u"><input id="p" type="password"></div>';
    expect(detectLoginForm(document).kind).toBe('none');
  });

  it('two separate forms are detected separately', () => {
    document.body.innerHTML = `<form id="f1"><input id="u1"><input id="p1" type="password"><button>Log in</button></form>
      <form id="f2"><input id="e2" type="email"><input id="a2" type="password"><input id="b2" type="password"><button>Sign up</button></form>`;
    expect(detectForms(document).map((d) => d.kind)).toEqual(['login', 'signup']);
  });
});

describe('delayed SPA render', () => {
  it('observeForms fires (debounced 300 ms) when the form appears; detection then finds it', async () => {
    vi.useFakeTimers();
    loadFixture('spa-delayed.html');
    expect(detectLoginForm(document).kind).toBe('none');
    const onChange = vi.fn();
    const stop = observeForms(document, onChange);
    $('#app').innerHTML =
      '<form id="login"><input id="u" name="user" autocomplete="username"><input id="p" type="password" name="pass"><button type="submit">Sign in</button></form>';
    await vi.advanceTimersByTimeAsync(299);
    expect(onChange).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(summary(detectLoginForm(document))).toEqual({
      kind: 'login',
      password: 'p',
      username: 'u',
      container: 'login',
    });
    stop();
    $('#app').innerHTML = '';
    await vi.advanceTimersByTimeAsync(1000);
    expect(onChange).toHaveBeenCalledTimes(1);
    vi.useRealTimers();
  });

  it('a field changing from type=text to type=password triggers a re-scan', async () => {
    vi.useFakeTimers();
    document.body.innerHTML =
      '<form><input id="u"><input id="p" type="text"><button>Go</button></form>';
    const onChange = vi.fn();
    const stop = observeForms(document, onChange);
    $('#p').setAttribute('type', 'password');
    await vi.advanceTimersByTimeAsync(300);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(detectLoginForm(document).kind).toBe('login');
    stop();
    vi.useRealTimers();
  });
});
