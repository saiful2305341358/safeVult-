// Plan step 3.11: D7 Create Master Password + D8 Recovery Key (AppFlow D7–D8).
import { act, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RECOVERY_FILE_NAME, recoveryKeyFile } from '../../src/dashboard/screens/RecoveryKey.js';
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

const KEY = 'ABCD-EFGH-JKMN-PQRS-TVWX-YZ01-2345-6789';

beforeEach(() => {
  resetHarness();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.location.hash = '';
});

async function fillD7(pw: string, confirm = pw) {
  await userEvent.type(screen.getByLabelText('Master Password'), pw);
  await userEvent.type(screen.getByLabelText('Confirm Master Password'), confirm);
}

describe('D7 Create Master Password', () => {
  it('shows the explainer; [Create vault] disabled until ≥ 12 chars and match', async () => {
    await renderDashboard('#/setup-vault', STATES.noVault);
    expect(
      screen.getByText(
        "Your Master Password encrypts your vault on this device. SecureVault can't see it or reset it.",
      ),
    ).toBeInTheDocument();
    const btn = screen.getByRole('button', { name: 'Create vault' });
    expect(btn).toBeDisabled();
    await fillD7('elevenchars', 'elevenchars'); // 11
    expect(btn).toBeDisabled();
    await userEvent.type(screen.getByLabelText('Master Password'), 'X'); // 12, no longer matches
    expect(btn).toBeDisabled();
    expect(screen.getByText("Passwords don't match.")).toBeInTheDocument();
    await userEvent.type(screen.getByLabelText('Confirm Master Password'), 'X');
    expect(btn).toBeEnabled();
  });

  it.each([
    ['abcdefghijk1', 'Fair'],
    ['Abcdefghij1!', 'Good'],
    ['correct horse battery staple', 'Strong'],
    ['short', 'Weak'],
  ])('strength meter: %s → %s', async (pw, label) => {
    await renderDashboard('#/setup-vault', STATES.noVault);
    await userEvent.type(screen.getByLabelText('Master Password'), pw);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('success → "Creating your vault…" while pending → D8 with the key (in memory only)', async () => {
    let resolve: (v: unknown) => void = () => undefined;
    on('vault.setup', () => new Promise((r) => (resolve = r)));
    await renderDashboard('#/setup-vault', STATES.noVault);
    await fillD7('correct horse battery staple');
    await userEvent.click(screen.getByRole('button', { name: 'Create vault' }));
    expect(screen.getByText('Creating your vault…', { selector: 'p' })).toHaveAttribute(
      'role',
      'status',
    );
    expect(sent('vault.setup')).toEqual([{ masterPassword: 'correct horse battery staple' }]);
    // The background unlocks and broadcasts before the response arrives (the real-Chrome order).
    broadcast(STATES.unlocked);
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/');
    });
    resolve({ recoveryKey: KEY });
    expect(await screen.findByLabelText('Recovery Key', { exact: true })).toHaveTextContent(KEY);
    expect(hashPath()).toBe('/recovery-key');
    expect(window.location.href).not.toContain(KEY.slice(0, 4));
  });

  it('response first, broadcast second → still D8 (order-independent)', async () => {
    on('vault.setup', () => ({ recoveryKey: KEY }));
    await renderDashboard('#/setup-vault', STATES.noVault);
    await fillD7('correct horse battery staple');
    await userEvent.click(screen.getByRole('button', { name: 'Create vault' }));
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/recovery-key');
    });
    broadcast(STATES.unlocked);
    expect(await screen.findByLabelText('Recovery Key', { exact: true })).toHaveTextContent(KEY);
    expect(hashPath()).toBe('/recovery-key');
  });

  it('while the key is pending, other routes redirect back to D8', async () => {
    on('vault.setup', () => ({ recoveryKey: KEY }));
    await renderDashboard('#/setup-vault', STATES.noVault);
    await fillD7('correct horse battery staple');
    await userEvent.click(screen.getByRole('button', { name: 'Create vault' }));
    broadcast(STATES.unlocked);
    await screen.findByLabelText('Recovery Key', { exact: true });
    window.location.hash = '#/passwords';
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/recovery-key');
    });
  });

  it('VAULT_EXISTS → state refreshed → D9', async () => {
    on('vault.setup', () => fail('VAULT_EXISTS'));
    await renderDashboard('#/setup-vault', STATES.noVault);
    await fillD7('correct horse battery staple');
    on('session.getState', () => STATES.locked);
    await userEvent.click(screen.getByRole('button', { name: 'Create vault' }));
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/unlock');
    });
  });
});

describe('D8 Save Recovery Key', () => {
  async function toD8(from: 'setup' | 'regenerate' = 'setup') {
    on('vault.setup', () => ({ recoveryKey: KEY }));
    await renderDashboard('#/setup-vault', STATES.noVault);
    if (from === 'setup') {
      await fillD7('correct horse battery staple');
      await userEvent.click(screen.getByRole('button', { name: 'Create vault' }));
      broadcast(STATES.unlocked);
      await screen.findByLabelText('Recovery Key', { exact: true });
    }
  }

  it('direct navigation to #/recovery-key without state redirects', async () => {
    await renderDashboard('#/recovery-key', STATES.unlocked);
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/');
    });
    expect(screen.queryByLabelText('Recovery Key', { exact: true })).toBeNull();
  });

  it('[Continue] disabled until the checkbox; then recovery.confirm → #/', async () => {
    await toD8();
    const cont = screen.getByRole('button', { name: 'Continue' });
    expect(cont).toBeDisabled();
    await userEvent.click(screen.getByLabelText('I saved my Recovery Key somewhere safe.'));
    expect(cont).toBeEnabled();
    await userEvent.click(cont);
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/');
    });
    expect(sent('recovery.confirm')).toEqual([undefined]);
  });

  it('download .txt: file name, content with email + date + key + instructions', async () => {
    expect(recoveryKeyFile(KEY, 'a@example.com', new Date('2026-11-30T10:00:00Z'))).toBe(
      [
        'SecureVault Recovery Key',
        '',
        'Account: a@example.com',
        'Created: 2026-11-30',
        '',
        KEY,
        '',
        'Keep this key somewhere safe and offline, for example printed or in another password manager.',
        'You need it only if you forget your Master Password: open SecureVault, choose',
        '"Forgot Master Password?" on the unlock screen, and enter this key.',
        'SecureVault cannot recover this key or your Master Password for you.',
        '',
      ].join('\n'),
    );
    await toD8();
    const createUrl = vi.fn(() => 'blob:x');
    URL.createObjectURL = createUrl;
    URL.revokeObjectURL = vi.fn();
    const clicks: HTMLAnchorElement[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      clicks.push(this);
    });
    await userEvent.click(screen.getByRole('button', { name: 'Download .txt' }));
    expect(clicks[0]?.download).toBe(RECOVERY_FILE_NAME);
    const blob = (createUrl.mock.calls[0] as unknown as [Blob])[0];
    expect(await blob.text()).toContain(`Account: a@example.com\n`);
    expect(await blob.text()).toContain(KEY);
  });

  it('copy → toast and the clipboard is cleared after 60 s', async () => {
    const user = userEvent.setup();
    await toD8();
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const write = vi.spyOn(navigator.clipboard, 'writeText');
    await user.click(screen.getByRole('button', { name: 'Copy' }));
    expect(await navigator.clipboard.readText()).toBe(KEY);
    expect(write).toHaveBeenLastCalledWith(KEY);
    expect(await screen.findByText('Copied — clipboard clears in 60 s')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await vi.waitFor(() => {
      expect(write).toHaveBeenLastCalledWith('');
    });
  });

  it('leaving without confirming triggers a beforeunload warning; not after confirming', async () => {
    await toD8();
    const ev = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
    await userEvent.click(screen.getByLabelText('I saved my Recovery Key somewhere safe.'));
    const ev2 = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(ev2);
    expect(ev2.defaultPrevented).toBe(false);
  });
});
