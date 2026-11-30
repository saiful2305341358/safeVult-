// Plan step 3.21: popup P0–P3 (AppFlow §4, UI §6.15).
import type { CookieMeta, CookieReport, SiteRecord } from '@securevault/shared';
import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { browser } from 'wxt/browser';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PopupApp, chipState } from '../../src/popup/App.js';
import { thirdPartyGroups } from '../../src/popup/CookieReportView.js';
import { STATES, broadcast, fail, on, resetHarness, sent } from './harness.js';

vi.mock('../../src/lib/messaging.js', async () => (await import('./harness.js')).messagingMock);

const meta = (name: string, over: Partial<CookieMeta> = {}): CookieMeta => ({
  name,
  domain: 'example.com',
  path: '/',
  secure: true,
  httpOnly: false,
  sameSite: 'lax',
  session: true,
  expiresAt: null,
  partitioned: false,
  party: 'first',
  category: 'essential',
  provider: null,
  description: null,
  guessed: false,
  ...over,
});
const counts = (cookies: CookieMeta[]): SiteRecord['counts'] => ({
  total: cookies.length,
  first: cookies.filter((c) => c.party === 'first').length,
  third: cookies.filter((c) => c.party === 'third').length,
  byCategory: {
    essential: cookies.filter((c) => c.category === 'essential').length,
    functional: 0,
    analytics: cookies.filter((c) => c.category === 'analytics').length,
    advertising: cookies.filter((c) => c.category === 'advertising').length,
    unknown: 0,
  },
});
const COOKIES = [
  meta('session_id'),
  meta('_ga', { category: 'analytics', provider: 'Google Analytics' }),
  meta('IDE', { domain: 'doubleclick.net', party: 'third', category: 'advertising' }),
  meta('test_cookie', { domain: 'doubleclick.net', party: 'third', category: 'advertising' }),
  meta('px', { domain: 'pixel.other.com', party: 'third', category: 'advertising' }),
];
const REPORT: CookieReport = {
  site: 'example.com',
  lastOrigin: 'https://example.com',
  firstVisitAt: 1,
  lastVisitAt: 2,
  visitCount: 3,
  thirdPartySites: ['doubleclick.net', 'other.com'],
  cookies: COOKIES,
  counts: counts(COOKIES),
  live: true,
};

beforeEach(() => {
  resetHarness(STATES.signedOut);
  vi.spyOn(browser.runtime, 'getManifest').mockReturnValue({ version: '0.1.0' } as never);
  on('cookies.getForActiveTab', () => REPORT);
  on('history.list', () => ({ sites: [] }));
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('P0 shell', () => {
  it.each([
    [STATES.signedOut, 'Signed out'],
    [STATES.locked, 'Locked'],
    [STATES.noVault, 'Locked'],
    [STATES.unlocked, 'Unlocked'],
  ])('vault chip for %o → %s', async (state, label) => {
    on('session.getState', () => state);
    render(<PopupApp />);
    expect(await screen.findByText(label)).toBeInTheDocument();
  });

  it('chip follows session.changed broadcasts', async () => {
    on('session.getState', () => STATES.unlocked);
    render(<PopupApp />);
    await screen.findByText('Unlocked');
    broadcast({ ...STATES.locked, lockReason: 'idle' });
    expect(await screen.findByText('Locked')).toBeInTheDocument();
    expect(chipState(null)).toBe('signed_out');
  });

  it('[Open Password Manager] and the chip → ui.openDashboard({route: state home}) then close', async () => {
    on('session.getState', () => STATES.locked);
    const close = vi.spyOn(window, 'close').mockImplementation(() => undefined);
    render(<PopupApp />);
    await screen.findByText('Locked');
    await userEvent.click(screen.getByRole('button', { name: 'Open Password Manager' }));
    await userEvent.click(screen.getByRole('button', { name: /^Vault: locked/ }));
    expect(sent('ui.openDashboard')).toEqual([{ route: '/unlock' }, { route: '/unlock' }]);
    expect(close).toHaveBeenCalledTimes(2);
  });

  it('footer tracking toggle: "Tracking: On" ↔ "Tracking paused"', async () => {
    let paused = false;
    on('settings.get', () => ({ theme: 'system', idleTimeoutMinutes: 30, trackingPaused: paused }));
    on('tracking.setPaused', (p) => {
      paused = (p as { paused: boolean }).paused;
      return { theme: 'system', idleTimeoutMinutes: 30, trackingPaused: paused };
    });
    render(<PopupApp />);
    const toggle = await screen.findByRole('switch', { name: 'Tracking: On' });
    await userEvent.click(toggle);
    expect(sent('tracking.setPaused')).toEqual([{ paused: true }]);
    expect(await screen.findByRole('switch', { name: 'Tracking paused' })).toHaveAttribute(
      'aria-checked',
      'false',
    );
    expect(
      await screen.findByText("Tracking is paused — this site isn't being saved to History."),
    ).toBeInTheDocument();
  });
});

describe('P1 This site', () => {
  it('loading: nothing for 100 ms, then 3 skeleton rows', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    on('cookies.getForActiveTab', () => new Promise(() => undefined));
    render(<PopupApp />);
    expect(screen.queryByRole('status', { name: 'Loading cookies' })).toBeNull();
    act(() => {
      vi.advanceTimersByTime(101);
    });
    const sk = await screen.findByRole('status', { name: 'Loading cookies' });
    expect(sk.children).toHaveLength(3);
  });

  it('restricted page copy', async () => {
    on('cookies.getForActiveTab', () => ({ restricted: true, reason: 'not_http' }));
    render(<PopupApp />);
    expect(
      await screen.findByText("SecureVault can't read cookies on this page."),
    ).toBeInTheDocument();
    expect(
      screen.getByText(
        'Chrome blocks extensions on internal pages like chrome:// and the Web Store.',
      ),
    ).toBeInTheDocument();
  });

  it('no cookies', async () => {
    on('cookies.getForActiveTab', () => ({ ...REPORT, cookies: [], counts: counts([]) }));
    render(<PopupApp />);
    expect(await screen.findByText(/No cookies found for/)).toHaveTextContent(
      'No cookies found for example.com.',
    );
    expect(screen.getByText(/Some sites store data in other ways/)).toBeInTheDocument();
  });

  it('data: summary counts, first-party group, third-party groups sorted by count', async () => {
    render(<PopupApp />);
    const summary = await screen.findByLabelText('Summary');
    expect(within(summary).getByText('Total').nextSibling).toHaveTextContent('5');
    expect(within(summary).getByText('First-party').nextSibling).toHaveTextContent('2');
    expect(within(summary).getByText('Third-party').nextSibling).toHaveTextContent('3');
    const groups = screen.getAllByRole('region').map((r) => r.getAttribute('aria-label'));
    expect(groups).toEqual([
      'First-party — example.com',
      'Third-party — doubleclick.net',
      'Third-party — pixel.other.com',
    ]);
    expect(thirdPartyGroups(COOKIES).map(([d, c]) => [d, c.length])).toEqual([
      ['doubleclick.net', 2],
      ['pixel.other.com', 1],
    ]);
  });

  it('error → copy + [Retry]', async () => {
    let n = 0;
    on('cookies.getForActiveTab', () => (++n === 1 ? fail('INTERNAL_ERROR') : REPORT));
    render(<PopupApp />);
    expect(
      await screen.findByText("Couldn't read cookies. Try reloading the page."),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(await screen.findByLabelText('Summary')).toBeInTheDocument();
  });
});

describe('P2 History / P3 detail', () => {
  const SUMMARY = (site: string, n: number) => ({
    site,
    lastVisitAt: Date.now() - n * 60_000,
    visitCount: n,
    counts: counts(COOKIES),
  });

  async function openHistory() {
    render(<PopupApp />);
    await userEvent.click(screen.getByRole('tab', { name: 'History' }));
  }

  it('empty', async () => {
    await openHistory();
    expect(
      await screen.findByText(
        'No sites recorded yet. Browse normally and SecureVault will list the sites you visit here.',
      ),
    ).toBeInTheDocument();
  });

  it('empty + paused → [Turn on]', async () => {
    on('settings.get', () => ({ theme: 'system', idleTimeoutMinutes: 30, trackingPaused: true }));
    on('tracking.setPaused', () => ({
      theme: 'system',
      idleTimeoutMinutes: 30,
      trackingPaused: false,
    }));
    await openHistory();
    expect(
      await screen.findByText('Tracking is paused. Turn it on to start recording sites.'),
    ).toBeInTheDocument();
    await userEvent.click(screen.getByRole('button', { name: 'Turn on' }));
    expect(sent('tracking.setPaused')).toEqual([{ paused: false }]);
  });

  it('rows, debounced search, no results', async () => {
    on('history.list', (p) => {
      const q = (p as { query?: string }).query ?? '';
      return {
        sites: [SUMMARY('alpha.com', 2), SUMMARY('beta.org', 1)].filter((s) => s.site.includes(q)),
      };
    });
    await openHistory();
    expect(await screen.findByText('alpha.com')).toBeInTheDocument();
    expect(screen.getAllByText('5 cookies')).toHaveLength(2);
    await userEvent.type(screen.getByRole('searchbox', { name: 'Search sites' }), 'zzz');
    expect(await screen.findByText('No sites match "zzz".')).toBeInTheDocument();
    expect(sent('history.list').at(-1)).toEqual({ query: 'zzz' });
  });

  it('clear history: confirm copy → history.clear → empty state', async () => {
    on('history.list', () => ({ sites: [SUMMARY('alpha.com', 2)] }));
    await openHistory();
    await userEvent.click(await screen.findByRole('button', { name: 'Clear history' }));
    const dlg = screen.getByRole('dialog', {
      name: "Delete all browsing history recorded by SecureVault? This can't be undone.",
    });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Delete' }));
    expect(sent('history.clear')).toEqual([undefined]);
    expect(await screen.findByText(/No sites recorded yet/)).toBeInTheDocument();
  });

  it('P3 detail shows visit stats; back keeps the search query', async () => {
    on('history.list', () => ({ sites: [SUMMARY('alpha.com', 2)] }));
    on('history.get', () => ({
      ...REPORT,
      site: 'alpha.com',
      thirdPartySites: ['a.com', 'b.com', 'c.com'],
    }));
    await openHistory();
    await userEvent.type(await screen.findByRole('searchbox', { name: 'Search sites' }), 'alp');
    await userEvent.click(await screen.findByRole('button', { name: /alpha\.com/ }));
    expect(await screen.findByText('Third-party domains contacted')).toBeInTheDocument();
    expect(screen.getByText('Third-party domains contacted').nextSibling).toHaveTextContent('3');
    expect(screen.getByText('Visits').nextSibling).toHaveTextContent('3');
    await userEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByRole('searchbox', { name: 'Search sites' })).toHaveValue('alp');
  });
});
