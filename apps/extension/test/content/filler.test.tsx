// Plan step 3.24: filler (TRD §10.4) — native setter + events, no overwrite, 2 s highlight.
import { act, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  HIGHLIGHT_MS,
  HIGHLIGHT_OUTLINE,
  fillField,
  fillLogin,
  setNativeValue,
} from '../../src/content/filler.js';

function ControlledLogin() {
  const [user, setUser] = useState('');
  const [pass, setPass] = useState('');
  return (
    <form>
      <input
        aria-label="user"
        value={user}
        onChange={(e) => {
          setUser(e.target.value);
        }}
      />
      <input
        aria-label="pass"
        type="password"
        value={pass}
        onChange={(e) => {
          setPass(e.target.value);
        }}
      />
      <p data-testid="state">{`${user}|${String(pass.length)}`}</p>
    </form>
  );
}

afterEach(() => {
  vi.useRealTimers();
});

describe('setNativeValue', () => {
  it('a React-controlled input receives the value (state updates, survives re-render)', () => {
    render(<ControlledLogin />);
    const user = screen.getByLabelText<HTMLInputElement>('user');
    const pass = screen.getByLabelText<HTMLInputElement>('pass');
    act(() => {
      fillLogin({ username: user, password: pass }, { username: 'alice', password: 's3cret' });
    });
    expect(screen.getByTestId('state')).toHaveTextContent('alice|6');
    expect(user.value).toBe('alice');
    expect(pass.value).toBe('s3cret');
  });

  it('plain assignment would NOT update React state (why the native setter is needed)', () => {
    render(<ControlledLogin />);
    const user = screen.getByLabelText<HTMLInputElement>('user');
    act(() => {
      user.value = 'alice';
      user.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(screen.getByTestId('state')).toHaveTextContent('|0');
  });

  it('dispatches bubbling input then change', () => {
    const el = document.createElement('input');
    document.body.append(el);
    const seen: string[] = [];
    document.body.addEventListener('input', (e) => seen.push(`${e.type}:${String(e.bubbles)}`));
    document.body.addEventListener('change', (e) => seen.push(`${e.type}:${String(e.bubbles)}`));
    setNativeValue(el, 'x');
    expect(seen).toEqual(['input:true', 'change:true']);
    el.remove();
  });
});

describe('fillField', () => {
  it('does not overwrite what the user typed', () => {
    const el = document.createElement('input');
    el.value = 'typed-by-user';
    const onInput = vi.fn();
    el.addEventListener('input', onInput);
    expect(fillField(el, 'alice')).toBe(false);
    expect(el.value).toBe('typed-by-user');
    expect(onInput).not.toHaveBeenCalled();
    expect(el.style.outline).toBe('');
  });

  it('same value already present → counts as filled, no events', () => {
    const el = document.createElement('input');
    el.value = 'alice';
    const onInput = vi.fn();
    el.addEventListener('input', onInput);
    expect(fillField(el, 'alice')).toBe(true);
    expect(onInput).not.toHaveBeenCalled();
  });

  it('highlight: 2 px accent outline for 2 s, then the page’s own outline comes back', () => {
    vi.useFakeTimers();
    const el = document.createElement('input');
    el.style.outline = '1px dotted red';
    const expected = document.createElement('input');
    expected.style.outline = HIGHLIGHT_OUTLINE;
    fillField(el, 'alice');
    expect(el.style.outline).toBe(expected.style.outline);
    vi.advanceTimersByTime(HIGHLIGHT_MS - 1);
    expect(el.style.outline).toBe(expected.style.outline);
    vi.advanceTimersByTime(1);
    expect(el.style.outline).toBe('1px dotted red');
  });
});

describe('fillLogin', () => {
  it('identifier step: username only; empty saved username leaves the field alone', () => {
    const u = document.createElement('input');
    expect(fillLogin({ username: u, password: null }, { username: 'bob', password: 'pw' })).toEqual(
      { username: true, password: false },
    );
    const u2 = document.createElement('input');
    const p2 = document.createElement('input');
    expect(fillLogin({ username: u2, password: p2 }, { username: '', password: 'pw' })).toEqual({
      username: false,
      password: true,
    });
    expect(u2.value).toBe('');
  });
});
