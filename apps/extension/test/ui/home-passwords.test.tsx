// Plan step 3.13: D11 Home + D12 All Passwords (AppFlow D11–D12).
import type { VaultItemSummary } from '@securevault/shared';
import { act, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { relativeTime, sitesWithMultipleAccounts } from '../../src/lib/format.js';
import { matches } from '../../src/dashboard/screens/AllPasswords.js';
import { STATES, hashPath, on, renderDashboard, resetHarness, sent } from './harness.js';

vi.mock('../../src/lib/messaging.js', async () => (await import('./harness.js')).messagingMock);

const NOW = Date.parse('2026-11-30T12:00:00Z');
const item = (n: number, over: Partial<VaultItemSummary> = {}): VaultItemSummary => ({
  id: `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`,
  url: `https://site${String(n)}.example/login`,
  origin: `https://site${String(n)}.example`,
  host: `site${String(n)}.example`,
  username: `user${String(n)}`,
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: new Date(NOW - n * 3_600_000).toISOString(),
  ...over,
});
const ITEMS = [
  item(1, { host: 'github.com', origin: 'https://github.com', username: 'octo' }),
  item(2, { host: 'github.com', origin: 'https://github.com', username: 'work' }),
  item(3, { host: 'wikipedia.org', origin: 'https://wikipedia.org', username: 'reader' }),
];

beforeEach(() => {
  resetHarness();
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.location.hash = '';
});

describe('helpers', () => {
  it('relativeTime / sitesWithMultipleAccounts / matches', () => {
    expect(relativeTime(NOW - 30_000, NOW)).toBe('just now');
    expect(relativeTime(NOW - 5 * 60_000, NOW)).toBe('5 minutes ago');
    expect(relativeTime(NOW - 86_400_000, NOW)).toBe('yesterday');
    expect(sitesWithMultipleAccounts(ITEMS)).toBe(1);
    expect(
      sitesWithMultipleAccounts([
        ...ITEMS,
        item(9, { origin: 'https://github.com', decryptError: true }),
      ]),
    ).toBe(1);
    expect(matches(ITEMS[0] as VaultItemSummary, 'GIT')).toBe(true);
    expect(matches(ITEMS[0] as VaultItemSummary, 'octo')).toBe(true);
    expect(matches(ITEMS[0] as VaultItemSummary, 'wiki')).toBe(false);
  });
});

describe('D11 Dashboard home', () => {
  it('empty vault: zero counts + empty state + [Add password]', async () => {
    on('recovery.status', () => ({ createdAt: '2026-11-01T00:00:00.000Z', confirmed: false }));
    await renderDashboard('#/', STATES.unlocked);
    expect(
      await screen.findByText(
        'No saved logins yet. Log in to any website and SecureVault will offer to save it, or add one manually.',
      ),
    ).toBeInTheDocument();
    const summary = screen.getByRole('region', { name: 'Summary' });
    expect(within(summary).getByText('Saved logins').nextSibling).toHaveTextContent('0');
    expect(await within(summary).findByText('Not confirmed')).toBeInTheDocument();
    expect(within(summary).getByText('30 min idle')).toBeInTheDocument();
  });

  it('cards and the 5 most recently updated logins', async () => {
    on('vault.list', () => ({ items: [...ITEMS, item(4), item(5), item(6), item(7)] }));
    on('settings.get', () => ({ theme: 'system', idleTimeoutMinutes: 0, trackingPaused: false }));
    await renderDashboard('#/', STATES.unlocked);
    const summary = screen.getByRole('region', { name: 'Summary' });
    await within(summary).findByText('7');
    expect(within(summary).getByText('Sites with multiple accounts').nextSibling).toHaveTextContent(
      '1',
    );
    expect(await within(summary).findByText('Saved')).toBeInTheDocument();
    expect(within(summary).getByText('Only when the browser closes')).toBeInTheDocument();
    const recent = screen.getByRole('region', { name: 'Recently updated' });
    expect(within(recent).getAllByRole('link')).toHaveLength(5);
    expect(within(recent).getAllByRole('link')[0]).toHaveAttribute(
      'href',
      `#/passwords/${ITEMS[0]?.id ?? ''}`,
    );
  });

  it('quick actions link to D13 and D16', async () => {
    await renderDashboard('#/', STATES.unlocked);
    expect(screen.getByRole('link', { name: 'Generate password' })).toHaveAttribute(
      'href',
      '#/generator',
    );
    expect(screen.getAllByRole('link', { name: 'Add password' })[0]).toHaveAttribute(
      'href',
      '#/passwords/new',
    );
  });
});

describe('D12 All Passwords', () => {
  it('loading: 6 skeleton rows with aria-busy', async () => {
    on('vault.list', () => new Promise(() => undefined));
    await renderDashboard('#/passwords', STATES.unlocked);
    const loading = screen.getByRole('status', { name: 'Loading logins' });
    expect(loading).toHaveAttribute('aria-busy', 'true');
    expect(loading.children).toHaveLength(6);
  });

  it('empty vault', async () => {
    await renderDashboard('#/passwords', STATES.unlocked);
    expect(
      await screen.findByText(/No saved logins yet\. Log in to any website/),
    ).toBeInTheDocument();
  });

  it('list → table rows; search filters (debounced) → no-results copy', async () => {
    on('vault.list', () => ({ items: ITEMS }));
    await renderDashboard('#/passwords', STATES.unlocked);
    const table = await screen.findByRole('table', { name: 'Saved logins' });
    expect(within(table).getAllByRole('row')).toHaveLength(4); // header + 3
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search logins' }), 'wiki');
    await vi.waitFor(() => {
      expect(within(screen.getByRole('table')).getAllByRole('row')).toHaveLength(2);
    });
    await userEvent.clear(screen.getByRole('searchbox'));
    await userEvent.type(screen.getByRole('searchbox'), 'zzz');
    expect(
      await screen.findByRole('heading', { name: 'No logins match "zzz"' }),
    ).toBeInTheDocument();
  });

  it('copy password → vault.getItem(reveal:true) → clipboard → toast → cleared after 60 s', async () => {
    const user = userEvent.setup();
    on('vault.list', () => ({ items: ITEMS }));
    on('vault.getItem', () => ({ ...ITEMS[0], password: 'hunter2-secret' }));
    await renderDashboard('#/passwords', STATES.unlocked);
    await screen.findByRole('table');
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const write = vi.spyOn(navigator.clipboard, 'writeText');
    await user.click(
      screen.getAllByRole('button', { name: 'Copy password for github.com' })[0] as HTMLElement,
    );
    expect(sent('vault.getItem')).toEqual([{ id: ITEMS[0]?.id, reveal: true }]);
    await vi.waitFor(() => {
      expect(write).toHaveBeenLastCalledWith('hunter2-secret');
    });
    expect(await screen.findByText('Password copied — clears in 60 s')).toBeInTheDocument();
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    await vi.waitFor(() => {
      expect(write).toHaveBeenLastCalledWith('');
    });
  });

  it('the list never requests passwords (reveal is only used by copy)', async () => {
    on('vault.list', () => ({ items: ITEMS }));
    await renderDashboard('#/passwords', STATES.unlocked);
    await screen.findByRole('table');
    expect(sent('vault.getItem')).toEqual([]);
    expect(document.body.textContent).not.toContain('hunter2');
  });

  it('delete: ⋯ menu → confirm "Delete login for {host} ({username})?" → vault.delete → row gone + toast', async () => {
    on('vault.list', () => ({ items: ITEMS }));
    await renderDashboard('#/passwords', STATES.unlocked);
    await screen.findByRole('table');
    await userEvent.click(
      screen.getAllByRole('button', { name: 'More actions for wikipedia.org' })[0] as HTMLElement,
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    const dialog = screen.getByRole('dialog', { name: 'Delete login for wikipedia.org (reader)?' });
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    expect(sent('vault.delete')).toEqual([{ id: ITEMS[2]?.id }]);
    await vi.waitFor(() => {
      expect(screen.queryByText('wikipedia.org')).toBeNull();
    });
    expect(screen.getByText('Login deleted')).toBeInTheDocument();
  });

  it('cancel delete keeps the row and sends nothing', async () => {
    on('vault.list', () => ({ items: ITEMS }));
    await renderDashboard('#/passwords', STATES.unlocked);
    await screen.findByRole('table');
    await userEvent.click(
      screen.getAllByRole('button', { name: 'More actions for wikipedia.org' })[0] as HTMLElement,
    );
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete' }));
    await userEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(sent('vault.delete')).toEqual([]);
    expect(screen.getByText('wikipedia.org')).toBeInTheDocument();
  });

  it('⋯ menu: View / Edit navigate; keyboard arrows + Esc', async () => {
    on('vault.list', () => ({ items: ITEMS }));
    await renderDashboard('#/passwords', STATES.unlocked);
    await screen.findByRole('table');
    const menuBtn = screen.getAllByRole('button', {
      name: 'More actions for wikipedia.org',
    })[0] as HTMLElement;
    await userEvent.click(menuBtn);
    expect(screen.getByRole('menuitem', { name: 'View' })).toHaveFocus();
    await userEvent.keyboard('{ArrowDown}');
    expect(screen.getByRole('menuitem', { name: 'Edit' })).toHaveFocus();
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('menu')).toBeNull();
    expect(menuBtn).toHaveFocus();
    await userEvent.click(menuBtn);
    await userEvent.click(screen.getByRole('menuitem', { name: 'Edit' }));
    expect(hashPath()).toBe(`/passwords/${ITEMS[2]?.id ?? ''}/edit`);
  });

  it('decrypt-error rows show the warning and only offer Delete', async () => {
    on('vault.list', () => ({
      items: [
        ITEMS[0],
        item(8, { url: '', origin: '', host: '', username: '', decryptError: true }),
      ],
    }));
    await renderDashboard('#/passwords', STATES.unlocked);
    expect(await screen.findByText("Can't decrypt this item")).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'More actions for this item' }));
    expect(screen.getAllByRole('menuitem').map((m) => m.textContent)).toEqual(['Delete']);
  });
});
