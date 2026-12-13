// Plan step 3.14: D13/D15 Add/Edit + D14 Detail (AppFlow D13–D15).
import type { VaultItemDTO, VaultItemSummary } from '@securevault/shared';
import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { normalizeUrl, tryNormalizeUrl } from '../../src/lib/url.js';
import { STATES, fail, hashPath, on, renderDashboard, resetHarness, sent } from './harness.js';

vi.mock('../../src/lib/messaging.js', async () => (await import('./harness.js')).messagingMock);

const ID = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const SUMMARY: VaultItemSummary = {
  id: ID,
  url: 'https://accounts.example.com/login',
  origin: 'https://accounts.example.com',
  host: 'accounts.example.com',
  username: 'zoe',
  createdAt: '2026-11-01T00:00:00.000Z',
  updatedAt: '2026-11-20T00:00:00.000Z',
};
const enc = (n: number) => ({
  iv: `IV${String(n)}AAAAAAAAAAAAAA`,
  ct: `CT${String(n)}${'B'.repeat(40)}`,
});
const DTO: VaultItemDTO = {
  id: ID,
  url: enc(1),
  username: enc(2),
  password: enc(3),
  version: 1,
  createdAt: SUMMARY.createdAt,
  updatedAt: SUMMARY.updatedAt,
};

beforeEach(() => {
  resetHarness();
});

afterEach(() => {
  vi.restoreAllMocks();
  window.location.hash = '';
});

describe('URL normalization (shared with the vault service)', () => {
  it('preview origin matches what will be stored', () => {
    expect(normalizeUrl('accounts.example.com/login')).toEqual({
      url: 'https://accounts.example.com/login',
      origin: 'https://accounts.example.com',
      host: 'accounts.example.com',
    });
    expect(tryNormalizeUrl('http://example.com')).toBeNull();
    expect(tryNormalizeUrl('http://localhost:5174/x')?.origin).toBe('http://localhost:5174');
  });
});

describe('D13 Add password', () => {
  async function fill(url: string, username = 'zoe', password = 'pw-123') {
    await userEvent.type(screen.getByLabelText('Website URL'), url);
    if (username !== '') await userEvent.type(screen.getByLabelText('Username'), username);
    await userEvent.type(screen.getByLabelText('Password', { exact: true }), password);
  }

  it('live preview "Will autofill on {origin}" from a bare domain', async () => {
    await renderDashboard('#/passwords/new', STATES.unlocked);
    await userEvent.type(screen.getByLabelText('Website URL'), 'accounts.example.com/login');
    expect(screen.getByText('Will autofill on', { exact: false })).toHaveTextContent(
      'Will autofill on https://accounts.example.com',
    );
  });

  it('invalid URL (plain http) → field error, nothing sent', async () => {
    await renderDashboard('#/passwords/new', STATES.unlocked);
    await fill('http://example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      screen.getByText('Enter a web address starting with https:// (or http://localhost).'),
    ).toBeInTheDocument();
    expect(sent('vault.create')).toEqual([]);
  });

  it('save → vault.create → D14', async () => {
    on('vault.create', () => SUMMARY);
    on('vault.getItem', () => SUMMARY);
    await renderDashboard('#/passwords/new', STATES.unlocked);
    await fill('accounts.example.com/login', '');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => {
      expect(hashPath()).toBe(`/passwords/${ID}`);
    });
    expect(sent('vault.create')).toEqual([
      { url: 'accounts.example.com/login', username: '', password: 'pw-123' },
    ]);
  });

  it('DUPLICATE_ITEM → warning with [Open existing] and [Save anyway] (force:true)', async () => {
    let calls = 0;
    on('vault.create', () => {
      calls++;
      return calls === 1 ? fail('DUPLICATE_ITEM', 'x', { itemId: OTHER }) : SUMMARY;
    });
    on('vault.getItem', () => SUMMARY);
    await renderDashboard('#/passwords/new', STATES.unlocked);
    await fill('accounts.example.com');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(
      await screen.findByText('You already saved this username for this site.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open existing' })).toHaveAttribute(
      'href',
      `#/passwords/${OTHER}`,
    );
    await userEvent.click(screen.getByRole('button', { name: 'Save anyway' }));
    await vi.waitFor(() => {
      expect(hashPath()).toBe(`/passwords/${ID}`);
    });
    expect(sent('vault.create')).toEqual([
      { url: 'accounts.example.com', username: 'zoe', password: 'pw-123' },
      { url: 'accounts.example.com', username: 'zoe', password: 'pw-123', force: true },
    ]);
  });
});

describe('D15 Edit password', () => {
  it('prefills from getItem(reveal:true) and saves via vault.update', async () => {
    on('vault.getItem', () => ({ ...SUMMARY, password: 'old-pw' }));
    on('vault.update', () => SUMMARY);
    await renderDashboard(`#/passwords/${ID}/edit`, STATES.unlocked);
    expect(
      await screen.findByDisplayValue('https://accounts.example.com/login'),
    ).toBeInTheDocument();
    expect(screen.getByLabelText('Password', { exact: true })).toHaveValue('old-pw');
    expect(screen.getByLabelText('Password', { exact: true })).toHaveAttribute('type', 'password');
    await userEvent.clear(screen.getByLabelText('Password', { exact: true }));
    await userEvent.type(screen.getByLabelText('Password', { exact: true }), 'new-pw');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    await vi.waitFor(() => {
      expect(sent('vault.update')).toEqual([
        { id: ID, url: 'https://accounts.example.com/login', username: 'zoe', password: 'new-pw' },
      ]);
    });
  });

  it('VERSION_CONFLICT → "This login was changed elsewhere." with [Reload]', async () => {
    on('vault.getItem', () => ({ ...SUMMARY, password: 'old-pw' }));
    on('vault.update', () => fail('VERSION_CONFLICT'));
    await renderDashboard(`#/passwords/${ID}/edit`, STATES.unlocked);
    await screen.findByDisplayValue('https://accounts.example.com/login');
    await userEvent.click(screen.getByRole('button', { name: 'Save' }));
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('This login was changed elsewhere.');
    expect(within(alert).getByRole('button', { name: 'Reload' })).toBeInTheDocument();
  });

  it('ITEM_NOT_FOUND → toast "This login no longer exists." → D12', async () => {
    on('vault.getItem', () => fail('ITEM_NOT_FOUND'));
    await renderDashboard(`#/passwords/${ID}/edit`, STATES.unlocked);
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/passwords');
    });
    expect(await screen.findByText('This login no longer exists.')).toBeInTheDocument();
  });
});

describe('D14 Password detail', () => {
  it('tab order: Encrypted first and selected on open; Decrypted only after a click (D-26)', async () => {
    on('vault.getItem', () => SUMMARY);
    on('vault.getEncrypted', () => DTO);
    await renderDashboard(`#/passwords/${ID}`, STATES.unlocked);
    const tabs = within(screen.getByRole('tablist', { name: 'Login views' })).getAllByRole('tab');
    expect(tabs.map((t) => t.textContent)).toEqual(['Encrypted (as stored on server)', 'Decrypted']);
    expect(tabs[0]).toHaveAttribute('aria-selected', 'true');
    expect(tabs[1]).toHaveAttribute('aria-selected', 'false');
    // Encrypted panel is shown without any click; the Decrypted panel is not rendered.
    expect(await screen.findByRole('region', { name: 'Password ciphertext' })).toBeInTheDocument();
    expect(screen.queryByText('Website')).toBeNull();
    expect(screen.queryByLabelText('Password hidden')).toBeNull();
    expect(sent('vault.getEncrypted')).toEqual([{ id: ID }]);
    const decrypted = screen.getByRole('tab', { name: 'Decrypted' });
    await userEvent.click(decrypted);
    expect(decrypted).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('Website')).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Password ciphertext' })).toBeNull();
  });

  it('every detail page opens on Encrypted with the password masked (D-26)', async () => {
    on('vault.getItem', (p) => {
      const { id, reveal } = p as { id: string; reveal: boolean };
      const base = id === ID ? SUMMARY : { ...SUMMARY, id: OTHER };
      return reveal ? { ...base, password: 's3cret!' } : base;
    });
    on('vault.getEncrypted', (p) => ({ ...DTO, id: (p as { id: string }).id }));
    await renderDashboard(`#/passwords/${ID}`, STATES.unlocked);
    await userEvent.click(screen.getByRole('tab', { name: 'Decrypted' }));
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(await screen.findByText('s3cret!')).toBeInTheDocument();
    window.location.hash = `#/passwords/${OTHER}`;
    expect(await screen.findByRole('region', { name: 'Password ciphertext' })).toBeInTheDocument();
    expect(screen.getByRole('tab', { name: 'Encrypted (as stored on server)' })).toHaveAttribute(
      'aria-selected',
      'true',
    );
    expect(screen.queryByText('s3cret!')).toBeNull();
    expect(sent('vault.getEncrypted')).toEqual([{ id: ID }, { id: OTHER }]);
  });

  it('password hidden until Show (reveal:false first, reveal:true only on Show)', async () => {
    on('vault.getItem', (p) =>
      (p as { reveal: boolean }).reveal ? { ...SUMMARY, password: 's3cret!' } : SUMMARY,
    );
    on('vault.getEncrypted', () => DTO);
    await renderDashboard(`#/passwords/${ID}`, STATES.unlocked);
    expect(
      await screen.findByRole('heading', { level: 1, name: 'accounts.example.com' }),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('tab', { name: 'Decrypted' }));
    expect(screen.getByLabelText('Password hidden')).toHaveTextContent('••••••••');
    expect(document.body.textContent).not.toContain('s3cret!');
    expect(sent('vault.getItem')).toEqual([{ id: ID, reveal: false }]);
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(await screen.findByText('s3cret!')).toBeInTheDocument();
    expect(sent('vault.getItem')).toEqual([
      { id: ID, reveal: false },
      { id: ID, reveal: true },
    ]);
    await userEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.queryByText('s3cret!')).toBeNull();
  });

  it('Encrypted tab: ciphertext (no IV, D-25) for all 3 fields with copy buttons + footnote', async () => {
    on('vault.getItem', () => SUMMARY);
    on('vault.getEncrypted', () => DTO);
    await renderDashboard(`#/passwords/${ID}`, STATES.unlocked);
    await userEvent.click(
      await screen.findByRole('tab', { name: 'Encrypted (as stored on server)' }),
    );
    for (const [n, label] of [
      [1, 'URL'],
      [2, 'Username'],
      [3, 'Password'],
    ] as const) {
      const section = await screen.findByRole('region', { name: `${label} ciphertext` });
      expect(within(section).queryByText(enc(n).iv)).toBeNull();
      expect(within(section).queryByText('IV (Base64)')).toBeNull();
      expect(within(section).queryByRole('button', { name: 'Copy IV (Base64)' })).toBeNull();
      expect(within(section).getByText(enc(n).ct)).toBeInTheDocument();
      expect(
        within(section).getByRole('button', { name: 'Copy Ciphertext + tag (Base64)' }),
      ).toBeInTheDocument();
    }
    expect(
      screen.getByText(/AES-256-GCM, 96-bit IV, AAD = item ID \+ field name\./),
    ).toBeInTheDocument();
    expect(sent('vault.getEncrypted')).toEqual([{ id: ID }]);
  });

  it('copy ciphertext copies the exact Base64', async () => {
    const user = userEvent.setup();
    on('vault.getItem', () => SUMMARY);
    on('vault.getEncrypted', () => DTO);
    await renderDashboard(`#/passwords/${ID}`, STATES.unlocked);
    await user.click(await screen.findByRole('tab', { name: 'Encrypted (as stored on server)' }));
    const section = await screen.findByRole('region', { name: 'Password ciphertext' });
    await user.click(
      within(section).getByRole('button', { name: 'Copy Ciphertext + tag (Base64)' }),
    );
    expect(await navigator.clipboard.readText()).toBe(enc(3).ct);
  });

  it('delete from detail → confirm → D12', async () => {
    on('vault.getItem', () => SUMMARY);
    on('vault.getEncrypted', () => DTO);
    await renderDashboard(`#/passwords/${ID}`, STATES.unlocked);
    await userEvent.click(await screen.findByRole('button', { name: 'Delete' }));
    const dialog = screen.getByRole('dialog', {
      name: 'Delete login for accounts.example.com (zoe)?',
    });
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    await vi.waitFor(() => {
      expect(hashPath()).toBe('/passwords');
    });
    expect(sent('vault.delete')).toEqual([{ id: ID }]);
  });
});
