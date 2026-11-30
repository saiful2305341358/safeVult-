// Plan step 3.12: D9 Unlock + D10 Recover vault (AppFlow D9–D10).
import { createRecoveryKey } from '@securevault/crypto';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { recoveryKeyLooksValid } from '../../src/dashboard/screens/RecoverVault.js';
import { STATES, fail, hashPath, on, renderDashboard, resetHarness, sent } from './harness.js';

vi.mock('../../src/lib/messaging.js', async () => (await import('./harness.js')).messagingMock);

const KEY = createRecoveryKey().display;
function typo(key: string): string {
  const chars = key.split('');
  chars[0] = chars[0] === 'A' ? 'B' : 'A';
  return chars.join('');
}

beforeEach(() => {
  resetHarness();
});

afterEach(() => {
  window.location.hash = '';
});

describe('D9 Unlock', () => {
  it('wrong Master Password → message, field cleared and refocused', async () => {
    on('vault.unlock', () => fail('WRONG_MASTER_PASSWORD'));
    await renderDashboard('#/unlock', STATES.locked);
    const input = screen.getByLabelText('Master Password');
    await userEvent.type(input, 'not my password');
    await userEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(await screen.findByText('Incorrect Master Password.')).toBeInTheDocument();
    const after = screen.getByLabelText('Master Password');
    expect(after).toHaveValue('');
    await vi.waitFor(() => {
      expect(after).toHaveFocus();
    });
    expect(after).toHaveAttribute('aria-invalid', 'true');
  });

  it('?next= is honoured after unlock', async () => {
    on('vault.unlock', () => STATES.unlocked);
    await renderDashboard('#/unlock?next=%2Fgenerator', STATES.locked);
    await userEvent.type(screen.getByLabelText('Master Password'), 'right password');
    await userEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/generator');
    });
    expect(sent('vault.unlock')).toEqual([{ masterPassword: 'right password' }]);
  });

  it('no ?next= → #/', async () => {
    on('vault.unlock', () => STATES.unlocked);
    await renderDashboard('#/unlock', STATES.locked);
    await userEvent.type(screen.getByLabelText('Master Password'), 'right password');
    await userEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/');
    });
  });

  it('NETWORK_ERROR → D9 copy with [Retry] that re-sends', async () => {
    let calls = 0;
    on('vault.unlock', () => {
      calls++;
      return calls === 1 ? fail('NETWORK_ERROR') : STATES.unlocked;
    });
    await renderDashboard('#/unlock', STATES.locked);
    await userEvent.type(screen.getByLabelText('Master Password'), 'pw');
    await userEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(
      await screen.findByText("Can't reach the SecureVault server. Check your connection."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/');
    });
  });

  it('empty field is rejected locally', async () => {
    await renderDashboard('#/unlock', STATES.locked);
    await userEvent.click(screen.getByRole('button', { name: 'Unlock' }));
    expect(screen.getByText('Enter your Master Password.')).toBeInTheDocument();
    expect(sent('vault.unlock')).toEqual([]);
  });

  it('links: Forgot Master Password? → D10; Sign out → auth.logout without "session ended" toast', async () => {
    on('auth.logout', () => ({}));
    await renderDashboard('#/unlock', STATES.locked);
    await userEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(sent('auth.logout')).toEqual([undefined]);
    await userEvent.click(screen.getByRole('link', { name: 'Forgot Master Password?' }));
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Recover your vault' }),
    ).toBeInTheDocument();
  });
});

describe('D10 Recover vault', () => {
  async function toStep2() {
    await renderDashboard('#/recover-vault', STATES.locked);
    await userEvent.click(screen.getByRole('button', { name: 'Send code to a@example.com' }));
    await screen.findByText('Step 2 of 3');
    expect(sent('recovery.start')).toEqual([undefined]);
  }

  async function fillStep2(key: string, code = '123456') {
    await userEvent.click(screen.getByLabelText('Digit 1 of 6'));
    await userEvent.keyboard(code);
    await userEvent.type(screen.getByLabelText('Recovery Key'), key);
  }

  async function toStep3() {
    await toStep2();
    await fillStep2(KEY);
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    await screen.findByText('Step 3 of 3');
  }

  async function fillStep3(pw = 'a brand new master password') {
    await userEvent.type(screen.getByLabelText('New Master Password'), pw);
    await userEvent.type(screen.getByLabelText('Confirm Master Password'), pw);
    await userEvent.click(screen.getByRole('button', { name: 'Recover vault' }));
  }

  it('local checksum validation: typo shown on blur and on Next, no message sent', async () => {
    expect(recoveryKeyLooksValid(KEY)).toBe(true);
    expect(recoveryKeyLooksValid(typo(KEY))).toBe(false);
    await toStep2();
    await fillStep2(typo(KEY));
    await userEvent.tab(); // blur
    expect(await screen.findByText('This Recovery Key has a typo.')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Next' }));
    expect(screen.getByText('Step 2 of 3')).toBeInTheDocument();
    expect(sent('recovery.complete')).toEqual([]);
  });

  it('auto-uppercases and inserts dashes while typing', async () => {
    await toStep2();
    await userEvent.type(
      screen.getByLabelText('Recovery Key'),
      KEY.replaceAll('-', '').toLowerCase(),
    );
    expect(screen.getByLabelText('Recovery Key')).toHaveValue(KEY);
  });

  it('happy path → recovery.complete → toast → #/', async () => {
    on('recovery.complete', () => STATES.unlocked);
    await toStep3();
    expect(screen.getByRole('button', { name: 'Recover vault' })).toBeDisabled();
    await fillStep3();
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/');
    });
    expect(
      screen.getByText('Vault recovered. Your new Master Password is active.'),
    ).toBeInTheDocument();
    expect(sent('recovery.complete')).toEqual([
      { code: '123456', recoveryKey: KEY, newMasterPassword: 'a brand new master password' },
    ]);
  });

  it('RECOVERY_GRANT_EXPIRED → message + back to step 1', async () => {
    on('recovery.complete', () => fail('RECOVERY_GRANT_EXPIRED'));
    await toStep3();
    await fillStep3();
    expect(await screen.findByText('Step 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      'This recovery session expired. Start again.',
    );
  });

  it('WRONG_RECOVERY_KEY → message + step 1 (the code was spent)', async () => {
    on('recovery.complete', () => fail('WRONG_RECOVERY_KEY'));
    await toStep3();
    await fillStep3();
    expect(await screen.findByText('Step 1 of 3')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(
      "This Recovery Key doesn't match your vault.",
    );
  });

  it('CODE_INVALID → back to step 2 with the attempts copy', async () => {
    on('recovery.complete', () => fail('CODE_INVALID', 'x', { attemptsLeft: 3 }));
    await toStep3();
    await fillStep3();
    expect(await screen.findByText('Step 2 of 3')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent("That code isn't right. 3 attempts left.");
  });

  it('footer: lost both → delete-account link into settings', async () => {
    await renderDashboard('#/recover-vault', STATES.locked);
    expect(
      screen.getByText(
        "Lost both your Master Password and Recovery Key? Your vault can't be decrypted by anyone, including us.",
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Delete account and start over' })).toHaveAttribute(
      'href',
      '#/settings?delete=1',
    );
  });
});
