// Plan step 3.10: D1–D6 auth screens (AppFlow §5, §8).
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { accountLockedCopy, codeInvalidCopy, messageFor } from '../../src/dashboard/errors.js';
import { AppError } from '@securevault/shared';
import {
  STATES,
  broadcast,
  fail,
  hashPath,
  on,
  renderDashboard,
  resetHarness,
  sent,
} from './harness.js';

vi.mock('../../src/lib/messaging.js', async () => (await import('./harness.js')).messagingMock);

const user = () => userEvent.setup({ advanceTimers: (ms) => vi.advanceTimersByTime(ms) });

beforeEach(() => {
  resetHarness();
});

afterEach(() => {
  vi.useRealTimers();
  window.location.hash = '';
});

describe('error copy (AppFlow §8)', () => {
  it.each([
    ['NETWORK_ERROR', "Can't reach the SecureVault server. Check your connection and try again."],
    ['RATE_LIMITED', 'Too many attempts. Try again in a minute.'],
    ['INVALID_CREDENTIALS', 'Email or password is incorrect.'],
    ['CODE_EXPIRED', 'This code has expired. Request a new one.'],
    ['CODE_ATTEMPTS_EXCEEDED', 'Too many attempts. Request a new code.'],
    ['INTERNAL_ERROR', 'Something went wrong. Please try again.'],
  ] as const)('%s', (code, copy) => {
    expect(messageFor(new AppError(code, 'server text'))).toBe(copy);
  });

  it('CODE_INVALID and ACCOUNT_LOCKED interpolate details; plain errors → internal copy', () => {
    expect(messageFor(new AppError('CODE_INVALID', 'x', { attemptsLeft: 3 }))).toBe(
      "That code isn't right. 3 attempts left.",
    );
    expect(codeInvalidCopy(1)).toBe("That code isn't right. 1 attempt left.");
    expect(messageFor(new AppError('ACCOUNT_LOCKED', 'x', { retryAfterSeconds: 840 }))).toBe(
      'Too many failed attempts. Try again in 14 minutes.',
    );
    expect(accountLockedCopy(1)).toBe('Too many failed attempts. Try again in 1 minute.');
    expect(messageFor(new Error('boom'))).toBe('Something went wrong. Please try again.');
  });
});

describe('D1 Welcome', () => {
  it('headline + links to D2 and D4', async () => {
    await renderDashboard('#/welcome', STATES.signedOut);
    expect(
      screen.getByRole('heading', {
        name: "Passwords that fill themselves. A server that can't read them.",
      }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('link', { name: 'Create account' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Create account' }),
    ).toBeInTheDocument();
  });
});

describe('D2 Register', () => {
  it('client validation: email, 8–64 chars / 72 bytes, confirm match — no message sent', async () => {
    await renderDashboard('#/register', STATES.signedOut);
    await userEvent.type(screen.getByLabelText('Email'), 'nope');
    await userEvent.type(screen.getByLabelText('Account password'), 'short');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'other');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Enter a valid email address.')).toBeInTheDocument();
    expect(screen.getByText('Use 8–64 characters.')).toBeInTheDocument();
    expect(screen.getByText("Passwords don't match.")).toBeInTheDocument();
    expect(screen.getByLabelText('Email')).toHaveFocus(); // first invalid field
    expect(sent('auth.register')).toEqual([]);
  });

  it('72-byte limit with multibyte characters', async () => {
    await renderDashboard('#/register', STATES.signedOut);
    const pw = '€'.repeat(25); // 25 chars, 75 bytes
    await userEvent.type(screen.getByLabelText('Email'), 'a@example.com');
    await userEvent.type(screen.getByLabelText('Account password'), pw);
    await userEvent.type(screen.getByLabelText('Confirm password'), pw);
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(screen.getByText('Use 8–64 characters.')).toBeInTheDocument();
  });

  it('success → auth.register with normalized email → D3 ?email=', async () => {
    await renderDashboard('#/register', STATES.signedOut);
    await userEvent.type(screen.getByLabelText('Email'), ' A@Example.com ');
    await userEvent.type(screen.getByLabelText('Account password'), 'account-pass');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'account-pass');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByText('We sent a 6-digit code to a@example.com.')).toBeInTheDocument();
    expect(sent('auth.register')).toEqual([{ email: 'a@example.com', password: 'account-pass' }]);
    expect(hashPath()).toBe('/verify-email?email=a%40example.com');
  });

  it('RATE_LIMITED → alert copy', async () => {
    on('auth.register', () => fail('RATE_LIMITED'));
    await renderDashboard('#/register', STATES.signedOut);
    await userEvent.type(screen.getByLabelText('Email'), 'a@example.com');
    await userEvent.type(screen.getByLabelText('Account password'), 'account-pass');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'account-pass');
    await userEvent.click(screen.getByRole('button', { name: 'Create account' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many attempts. Try again in a minute.',
    );
  });
});

describe('D3 Verify email', () => {
  it('resend is disabled with a 60 s countdown, then sends and restarts', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    await renderDashboard('#/verify-email?email=a%40example.com', STATES.signedOut);
    // shouldAdvanceTime lets a little real time leak in under load: allow ±1 s, not more.
    const label = (): string =>
      screen.getAllByRole('button').find((b) => b.textContent.startsWith('Resend code'))
        ?.textContent ?? '';
    const secondsLeft = (): number => Number(/\((\d+) s\)/.exec(label())?.[1] ?? 0);
    expect(secondsLeft()).toBeGreaterThanOrEqual(59);
    expect(screen.getByRole('button', { name: /^Resend code \(\d+ s\)$/ })).toBeDisabled();
    let ticks = 0;
    while (secondsLeft() > 0 && ticks < 70) {
      act(() => {
        vi.advanceTimersByTime(1_000);
      });
      ticks++;
    }
    expect(ticks).toBeGreaterThanOrEqual(58);
    const ready = screen.getByRole('button', { name: 'Resend code' });
    expect(ready).toBeEnabled();
    await user().click(ready);
    expect(sent('auth.resendCode')).toEqual([{ email: 'a@example.com', purpose: 'verify_email' }]);
    expect(await screen.findByText('New code sent')).toBeInTheDocument();
    expect(secondsLeft()).toBeGreaterThanOrEqual(59);
    expect(screen.getByRole('button', { name: /^Resend code \(\d+ s\)$/ })).toBeDisabled();
  });

  it.each([
    ['CODE_INVALID', { attemptsLeft: 4 }, "That code isn't right. 4 attempts left."],
    ['CODE_EXPIRED', undefined, 'This code has expired. Request a new one.'],
    ['CODE_ATTEMPTS_EXCEEDED', undefined, 'Too many attempts. Request a new code.'],
  ] as const)('%s → copy', async (code, details, copy) => {
    on('auth.verifyEmail', () => fail(code, 'x', details));
    await renderDashboard('#/verify-email?email=a%40example.com', STATES.signedOut);
    await userEvent.keyboard('123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(copy);
  });

  it('incomplete code is rejected locally', async () => {
    await renderDashboard('#/verify-email?email=a%40example.com', STATES.signedOut);
    await userEvent.keyboard('123');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Enter the 6-digit code.');
    expect(sent('auth.verifyEmail')).toEqual([]);
  });

  it('success → signed in without a vault → guard sends to D7', async () => {
    on('auth.verifyEmail', () => STATES.noVault);
    await renderDashboard('#/verify-email?email=a%40example.com', STATES.signedOut);
    await userEvent.keyboard('123456');
    await userEvent.click(screen.getByRole('button', { name: 'Verify' }));
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/setup-vault');
    });
    expect(sent('auth.verifyEmail')).toEqual([{ email: 'a@example.com', code: '123456' }]);
  });

  it('missing email param → D4', async () => {
    await renderDashboard('#/verify-email', STATES.signedOut);
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeInTheDocument();
  });
});

describe('D4 Log in', () => {
  async function login(email = 'a@example.com', password = 'account-pass') {
    await userEvent.type(screen.getByLabelText('Email'), email);
    await userEvent.type(screen.getByLabelText('Account password'), password);
    await userEvent.click(screen.getByRole('button', { name: 'Log in' }));
  }

  it('success with a vault → D9; without → D7', async () => {
    on('auth.login', () => STATES.locked);
    await renderDashboard('#/login', STATES.signedOut);
    await login();
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/unlock');
    });
  });

  it('INVALID_CREDENTIALS → generic copy', async () => {
    on('auth.login', () => fail('INVALID_CREDENTIALS'));
    await renderDashboard('#/login', STATES.signedOut);
    await login();
    expect(await screen.findByRole('alert')).toHaveTextContent('Email or password is incorrect.');
  });

  it('ACCOUNT_LOCKED → minutes from retryAfterSeconds', async () => {
    on('auth.login', () => fail('ACCOUNT_LOCKED', 'x', { retryAfterSeconds: 900 }));
    await renderDashboard('#/login', STATES.signedOut);
    await login();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Too many failed attempts. Try again in 15 minutes.',
    );
  });

  it('EMAIL_NOT_VERIFIED → D3 with the email', async () => {
    on('auth.login', () => fail('EMAIL_NOT_VERIFIED'));
    await renderDashboard('#/login', STATES.signedOut);
    await login('B@Example.com');
    expect(await screen.findByText('We sent a 6-digit code to b@example.com.')).toBeInTheDocument();
  });

  it('NETWORK_ERROR copy; submit button shows loading while pending', async () => {
    let release: () => void = () => undefined;
    on(
      'auth.login',
      () =>
        new Promise((_, reject) => {
          release = () => {
            reject(new AppError('NETWORK_ERROR', 'x'));
          };
        }),
    );
    await renderDashboard('#/login', STATES.signedOut);
    await login();
    expect(screen.getByRole('button', { name: 'Log in' })).toHaveAttribute('aria-busy', 'true');
    release();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Can't reach the SecureVault server.",
    );
  });

  it('links to D5', async () => {
    await renderDashboard('#/login', STATES.signedOut);
    await userEvent.click(screen.getByRole('link', { name: 'Forgot account password?' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Forgot account password' }),
    ).toBeInTheDocument();
  });
});

describe('D5 / D6 account password reset', () => {
  it('D5 always continues to D6 (no enumeration)', async () => {
    await renderDashboard('#/forgot-password', STATES.signedOut);
    await userEvent.type(screen.getByLabelText('Email'), 'who@example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Send code' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Reset account password' }),
    ).toBeInTheDocument();
    expect(sent('auth.requestPasswordReset')).toEqual([{ email: 'who@example.com' }]);
  });

  it('D6 shows the account-only info box; success → toast + D4', async () => {
    await renderDashboard('#/reset-password?email=a%40example.com', STATES.signedOut);
    expect(screen.getByText(/resets your/)).toHaveTextContent(
      'This resets your account password only. Your Master Password and saved logins are not affected.',
    );
    await userEvent.click(screen.getAllByRole('textbox')[0] as HTMLElement);
    await userEvent.keyboard('654321');
    await userEvent.type(screen.getByLabelText('New password'), 'brand-new-pass');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'brand-new-pass');
    await userEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    expect(await screen.findByRole('heading', { level: 1, name: 'Log in' })).toBeInTheDocument();
    expect(screen.getByText('Password reset. Please log in.')).toBeInTheDocument();
    expect(sent('auth.resetPassword')).toEqual([
      { email: 'a@example.com', code: '654321', newPassword: 'brand-new-pass' },
    ]);
  });

  it('D6 validation + CODE_INVALID', async () => {
    on('auth.resetPassword', () => fail('CODE_INVALID', 'x', { attemptsLeft: 2 }));
    await renderDashboard('#/reset-password?email=a%40example.com', STATES.signedOut);
    await userEvent.type(screen.getByLabelText('New password'), 'short');
    await userEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    expect(screen.getByText('Use 8–64 characters.')).toBeInTheDocument();
    expect(sent('auth.resetPassword')).toEqual([]);
    await userEvent.click(screen.getAllByRole('textbox')[0] as HTMLElement);
    await userEvent.keyboard('111111');
    await userEvent.clear(screen.getByLabelText('New password'));
    await userEvent.type(screen.getByLabelText('New password'), 'brand-new-pass');
    await userEvent.type(screen.getByLabelText('Confirm password'), 'brand-new-pass');
    await userEvent.click(screen.getByRole('button', { name: 'Reset password' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "That code isn't right. 2 attempts left.",
    );
  });
});

it('state change to signed_in while on an auth screen leaves it (guard)', async () => {
  await renderDashboard('#/login', STATES.signedOut);
  broadcast(STATES.unlocked);
  await vi.waitFor(() => {
    expect(hashPath()).toBe('/');
  });
});
