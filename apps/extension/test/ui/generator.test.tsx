// Plan step 3.15: D16 Password generator (AppFlow D16).
import { CHARSETS } from '@securevault/crypto';
import { fireEvent, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clampLength } from '../../src/dashboard/screens/Generator.js';
import { STATES, on, renderDashboard, resetHarness, sendMock, sent } from './harness.js';

vi.mock('../../src/lib/messaging.js', async () => (await import('./harness.js')).messagingMock);

const generated = (): string => screen.getByLabelText('Generated password').textContent;

beforeEach(() => {
  resetHarness();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.location.hash = '';
});

describe('D16 page', () => {
  it('defaults: 20 characters, all four classes on, strength shown; generated locally (no message)', async () => {
    await renderDashboard('#/generator', STATES.unlocked);
    expect(generated()).toHaveLength(20);
    for (const name of ['Uppercase', 'Lowercase', 'Digits', 'Symbols']) {
      expect(screen.getByRole('switch', { name })).toHaveAttribute('aria-checked', 'true');
    }
    expect(screen.getByText(/^Strength: (Weak|Fair|Good|Strong)$/)).toBeInTheDocument();
    const before = sendMock.mock.calls.length;
    await userEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    await userEvent.click(screen.getByRole('switch', { name: 'Symbols' }));
    expect(sendMock.mock.calls.length).toBe(before);
  });

  it('the last enabled toggle cannot be turned off', async () => {
    await renderDashboard('#/generator', STATES.unlocked);
    for (const name of ['Uppercase', 'Lowercase', 'Digits']) {
      await userEvent.click(screen.getByRole('switch', { name }));
    }
    const symbols = screen.getByRole('switch', { name: 'Symbols' });
    expect(symbols).toBeDisabled();
    await userEvent.click(symbols);
    expect(symbols).toHaveAttribute('aria-checked', 'true');
    expect(Array.from(generated()).every((c) => CHARSETS.symbols.includes(c))).toBe(true);
    // Re-enabling another class unlocks it again.
    await userEvent.click(screen.getByRole('switch', { name: 'Digits' }));
    expect(symbols).toBeEnabled();
  });

  it('length: slider and number input, clamped to 8–64', async () => {
    expect([
      clampLength(7),
      clampLength(8),
      clampLength(64),
      clampLength(65),
      clampLength(Number.NaN),
    ]).toEqual([8, 8, 64, 64, 20]);
    await renderDashboard('#/generator', STATES.unlocked);
    const slider = screen.getByLabelText('Length');
    expect(slider).toHaveAttribute('min', '8');
    expect(slider).toHaveAttribute('max', '64');
    fireEvent.change(slider, { target: { value: '64' } });
    expect(generated()).toHaveLength(64);
    const num = screen.getByLabelText('Length (number)');
    fireEvent.change(num, { target: { value: '3' } });
    expect(generated()).toHaveLength(8);
    fireEvent.change(num, { target: { value: '99' } });
    expect(generated()).toHaveLength(64);
  });

  it('Regenerate changes the password', async () => {
    await renderDashboard('#/generator', STATES.unlocked);
    const first = generated();
    await userEvent.click(screen.getByRole('button', { name: 'Regenerate' }));
    expect(generated()).not.toBe(first);
  });
});

describe('D16 as a modal from D13', () => {
  it('"Use this password" returns the value to the form and closes the modal', async () => {
    on('vault.create', (p) => ({
      id: '00000000-0000-4000-8000-000000000001',
      url: 'https://example.com/',
      origin: 'https://example.com',
      host: 'example.com',
      username: '',
      createdAt: '2026-11-30T00:00:00.000Z',
      updatedAt: '2026-11-30T00:00:00.000Z',
      ...(p as object),
    }));
    await renderDashboard('#/passwords/new', STATES.unlocked);
    await userEvent.click(screen.getByRole('button', { name: 'Generate' }));
    const dialog = screen.getByRole('dialog', { name: 'Password generator' });
    const value = within(dialog).getByLabelText('Generated password').textContent;
    expect(value).toHaveLength(20);
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use this password' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByLabelText('Password', { exact: true })).toHaveValue(value);
    await userEvent.type(screen.getByLabelText('Website URL'), 'example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => {
      expect(sent('vault.create')).toEqual([{ url: 'example.com', username: '', password: value }]);
    });
  });

  it('closing the modal leaves the password field unchanged', async () => {
    await renderDashboard('#/passwords/new', STATES.unlocked);
    await userEvent.type(screen.getByLabelText('Password', { exact: true }), 'mine');
    await userEvent.click(screen.getByRole('button', { name: 'Generate' }));
    await userEvent.keyboard('{Escape}');
    expect(screen.getByLabelText('Password', { exact: true })).toHaveValue('mine');
  });
});
