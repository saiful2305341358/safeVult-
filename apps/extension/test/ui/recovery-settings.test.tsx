// Plan step 3.16: D17 Recovery + D18 Settings (AppFlow D17–D18, TRD §5.2).
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Settings } from '@securevault/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PERMISSIONS } from '../../src/dashboard/permissions.js';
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

let settings: Settings;
beforeEach(() => {
  resetHarness();
  settings = { theme: 'system', idleTimeoutMinutes: 30, trackingPaused: false };
  on('settings.get', () => settings);
  on('settings.update', (p) => (settings = { ...settings, ...(p as Partial<Settings>) }));
  on(
    'tracking.setPaused',
    (p) => (settings = { ...settings, trackingPaused: (p as { paused: boolean }).paused }),
  );
});

afterEach(() => {
  window.location.hash = '';
  window.localStorage.clear();
});

describe('D18 Settings (unlocked)', () => {
  it('theme switch applies data-theme immediately and persists via settings.update', async () => {
    await renderDashboard('#/settings', STATES.unlocked);
    await userEvent.click(await screen.findByRole('radio', { name: 'Dark' }));
    await vi.waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('dark');
    });
    expect(window.localStorage.getItem('sv.theme')).toBe('dark');
    expect(sent('settings.update')).toEqual([{ theme: 'dark' }]);
    await userEvent.click(screen.getByRole('radio', { name: 'Light' }));
    await vi.waitFor(() => {
      expect(document.documentElement.dataset.theme).toBe('light');
    });
  });

  it('auto-lock options (5/15/30/60/browser close) are saved', async () => {
    await renderDashboard('#/settings', STATES.unlocked);
    const group = await screen.findByRole('radiogroup', { name: 'Auto-lock after' });
    expect(
      within(group)
        .getAllByRole('radio')
        .map((r) => r.textContent),
    ).toEqual(['5 min', '15 min', '30 min', '60 min', 'Only when browser closes']);
    expect(within(group).getByRole('radio', { name: '30 min' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
    await userEvent.click(within(group).getByRole('radio', { name: 'Only when browser closes' }));
    await userEvent.click(within(group).getByRole('radio', { name: '5 min' }));
    expect(sent('settings.update')).toEqual([{ idleTimeoutMinutes: 0 }, { idleTimeoutMinutes: 5 }]);
  });

  it('pause tracking toggle → tracking.setPaused', async () => {
    await renderDashboard('#/settings', STATES.unlocked);
    await userEvent.click(await screen.findByRole('switch', { name: 'Pause tracking' }));
    expect(sent('tracking.setPaused')).toEqual([{ paused: true }]);
    expect(screen.getByRole('switch', { name: 'Pause tracking' })).toHaveAttribute(
      'aria-checked',
      'true',
    );
  });

  it('clear history asks first, then history.clear', async () => {
    await renderDashboard('#/settings', STATES.unlocked);
    await userEvent.click(screen.getByRole('button', { name: 'Clear history now' }));
    const dlg = screen.getByRole('dialog', {
      name: "Delete all browsing history recorded by SecureVault? This can't be undone.",
    });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete' }));
    expect(sent('history.clear')).toEqual([undefined]);
  });

  describe('change Master Password modal', () => {
    async function open() {
      await renderDashboard('#/settings', STATES.unlocked);
      await userEvent.click(screen.getByRole('button', { name: 'Change Master Password' }));
      return screen.getByRole('dialog', { name: 'Change Master Password' });
    }

    it('disabled until current + ≥ 12-char new + matching confirm', async () => {
      const dlg = await open();
      const submit = within(dlg).getByRole('button', { name: 'Change Master Password' });
      expect(submit).toBeDisabled();
      await userEvent.type(within(dlg).getByLabelText('Current Master Password'), 'old');
      await userEvent.type(within(dlg).getByLabelText('New Master Password'), 'short');
      expect(submit).toBeDisabled();
      await userEvent.type(within(dlg).getByLabelText('New Master Password'), ' but now long');
      await userEvent.type(
        within(dlg).getByLabelText('Confirm new Master Password'),
        'short but now long',
      );
      expect(submit).toBeEnabled();
    });

    it('WRONG_MASTER_PASSWORD shows the error inside the modal', async () => {
      on('vault.changeMasterPassword', () => fail('WRONG_MASTER_PASSWORD'));
      const dlg = await open();
      await userEvent.type(within(dlg).getByLabelText('Current Master Password'), 'wrong');
      await userEvent.type(
        within(dlg).getByLabelText('New Master Password'),
        'a new master password',
      );
      await userEvent.type(
        within(dlg).getByLabelText('Confirm new Master Password'),
        'a new master password',
      );
      await userEvent.click(within(dlg).getByRole('button', { name: 'Change Master Password' }));
      expect(await within(dlg).findByRole('alert')).toHaveTextContent('Incorrect Master Password.');
    });

    it('success → toast + closed', async () => {
      on('vault.changeMasterPassword', () => ({}));
      const dlg = await open();
      await userEvent.type(within(dlg).getByLabelText('Current Master Password'), 'current one');
      await userEvent.type(
        within(dlg).getByLabelText('New Master Password'),
        'a new master password',
      );
      await userEvent.type(
        within(dlg).getByLabelText('Confirm new Master Password'),
        'a new master password',
      );
      await userEvent.click(within(dlg).getByRole('button', { name: 'Change Master Password' }));
      expect(await screen.findByText('Master Password changed.')).toBeInTheDocument();
      expect(screen.queryByRole('dialog')).toBeNull();
      expect(sent('vault.changeMasterPassword')).toEqual([
        { currentMasterPassword: 'current one', newMasterPassword: 'a new master password' },
      ]);
    });
  });

  describe('delete account', () => {
    it('requires the account password AND typing DELETE', async () => {
      await renderDashboard('#/settings', STATES.unlocked);
      await userEvent.click(screen.getByRole('button', { name: 'Delete account' }));
      const dlg = screen.getByRole('dialog', { name: 'Delete account' });
      const confirm = within(dlg).getByRole('button', { name: 'Delete account' });
      expect(confirm).toBeDisabled();
      await userEvent.type(within(dlg).getByLabelText('Account password'), 'account-pass');
      expect(confirm).toBeDisabled();
      await userEvent.type(within(dlg).getByLabelText('Type DELETE to confirm'), 'delete');
      expect(confirm).toBeDisabled();
      await userEvent.clear(within(dlg).getByLabelText('Type DELETE to confirm'));
      await userEvent.type(within(dlg).getByLabelText('Type DELETE to confirm'), 'DELETE');
      expect(confirm).toBeEnabled();
    });

    it('success → auth.deleteAccount → D1 + "Account deleted" (no "session ended")', async () => {
      on('auth.deleteAccount', () => {
        setTimeout(() => {
          broadcast({ ...STATES.signedOut, lockReason: 'signed_out' });
        }, 0);
        return {};
      });
      await renderDashboard('#/settings', STATES.unlocked);
      await userEvent.click(screen.getByRole('button', { name: 'Delete account' }));
      const dlg = screen.getByRole('dialog', { name: 'Delete account' });
      await userEvent.type(within(dlg).getByLabelText('Account password'), 'account-pass');
      await userEvent.type(within(dlg).getByLabelText('Type DELETE to confirm'), 'DELETE');
      await userEvent.click(within(dlg).getByRole('button', { name: 'Delete account' }));
      await vi.waitFor(() => {
        expect(hashPath()).toBe('/welcome');
      });
      expect(screen.getByText('Account deleted')).toBeInTheDocument();
      expect(screen.queryByText('Your session ended. Please log in again.')).toBeNull();
      expect(sent('auth.deleteAccount')).toEqual([{ password: 'account-pass' }]);
    });

    it('wrong password → error in the modal', async () => {
      on('auth.deleteAccount', () => fail('INVALID_CREDENTIALS'));
      await renderDashboard('#/settings', STATES.unlocked);
      await userEvent.click(screen.getByRole('button', { name: 'Delete account' }));
      const dlg = screen.getByRole('dialog', { name: 'Delete account' });
      await userEvent.type(within(dlg).getByLabelText('Account password'), 'wrong-pass');
      await userEvent.type(within(dlg).getByLabelText('Type DELETE to confirm'), 'DELETE');
      await userEvent.click(within(dlg).getByRole('button', { name: 'Delete account' }));
      expect(await within(dlg).findByRole('alert')).toHaveTextContent(
        'Email or password is incorrect.',
      );
    });
  });

  it('permissions text matches TRD §5.2', async () => {
    const trd = readFileSync(join(import.meta.dirname, '../../../../docs/04_TRD.md'), 'utf8');
    const table = trd.slice(
      trd.indexOf('### 5.2 Permission justifications'),
      trd.indexOf('### 5.3'),
    );
    const rows = [...table.matchAll(/^\| (`?)([^|`]+)\1 \| (.+) \|$/gm)]
      .map((m) => ({ name: (m[2] ?? '').trim(), why: (m[3] ?? '').trim() }))
      .filter((r) => r.name !== 'Permission' && !r.name.startsWith('---'));
    expect(PERMISSIONS).toEqual(rows);
    await renderDashboard('#/settings', STATES.unlocked);
    const section = screen.getByRole('region', { name: 'Permissions' });
    for (const p of PERMISSIONS) {
      expect(within(section).getByText(p.name)).toBeInTheDocument();
      expect(within(section).getByText(p.why.replaceAll('*', ''))).toBeInTheDocument();
    }
  });

  it('sign out → auth.logout → D1', async () => {
    on('auth.logout', () => {
      setTimeout(() => {
        broadcast({ ...STATES.signedOut, lockReason: 'signed_out' });
      }, 0);
      return {};
    });
    await renderDashboard('#/settings', STATES.unlocked);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/welcome');
    });
    expect(screen.queryByText('Your session ended. Please log in again.')).toBeNull();
  });
});

describe('D18 Settings (locked)', () => {
  it('only Appearance, Cookie tracking and Sign out are visible', async () => {
    await renderDashboard('#/settings', STATES.locked);
    expect(screen.getByRole('region', { name: 'Appearance' })).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Cookie tracking' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Security' })).toBeNull();
    expect(screen.queryByRole('region', { name: 'Permissions' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Delete account' })).toBeNull();
    expect(screen.queryByLabelText('Email')).toBeNull();
  });

  it('?delete=1 (from D10 "Delete account and start over") opens the delete dialog', async () => {
    await renderDashboard('#/settings?delete=1', STATES.locked);
    expect(await screen.findByRole('dialog', { name: 'Delete account' })).toBeInTheDocument();
  });
});

describe('D17 Recovery', () => {
  it('status: created date + confirmed', async () => {
    on('recovery.status', () => ({ createdAt: '2026-11-03T10:00:00.000Z', confirmed: true }));
    await renderDashboard('#/recovery', STATES.unlocked);
    expect(await screen.findByText('Recovery Key created Nov 3, 2026')).toBeInTheDocument();
    expect(screen.getByText('Confirmed')).toBeInTheDocument();
  });

  it('not confirmed → warning', async () => {
    on('recovery.status', () => ({ createdAt: '2026-11-03T10:00:00.000Z', confirmed: false }));
    await renderDashboard('#/recovery', STATES.unlocked);
    expect(await screen.findByText('Recovery Key not confirmed')).toBeInTheDocument();
  });

  it('regenerate: confirm "Your current Recovery Key will stop working." → D8 → Continue → back to #/recovery', async () => {
    on('recovery.regenerate', () => ({ recoveryKey: 'NEWK-EYAB-CDEF-GHJK-MNPQ-RSTV-WXYZ-0123' }));
    on('recovery.confirm', () => ({}));
    await renderDashboard('#/recovery', STATES.unlocked);
    await userEvent.click(screen.getByRole('button', { name: 'Generate new Recovery Key' }));
    const dlg = screen.getByRole('dialog', { name: 'Generate a new Recovery Key?' });
    expect(dlg).toHaveTextContent('Your current Recovery Key will stop working.');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Generate new key' }));
    expect(await screen.findByLabelText('Recovery Key', { exact: true })).toHaveTextContent(
      'NEWK-EYAB',
    );
    expect(hashPath()).toBe('/recovery-key');
    await userEvent.click(screen.getByLabelText('I saved my Recovery Key somewhere safe.'));
    await userEvent.click(screen.getByRole('button', { name: 'Continue' }));
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/recovery');
    });
  });
});
