// Plan step 3.8: theme resolution + application (UI §1.3).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { applyTheme, resolveTheme } from '../../src/ui/theme/theme.js';

function mockMedia(dark: boolean) {
  const listeners: (() => void)[] = [];
  const mql = {
    matches: dark,
    addEventListener: (_: string, l: () => void) => listeners.push(l),
    removeEventListener: vi.fn(),
  };
  vi.spyOn(window, 'matchMedia').mockReturnValue(mql as unknown as MediaQueryList);
  return {
    set(next: boolean) {
      mql.matches = next;
      for (const l of listeners) l();
    },
    mql,
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
});

describe('theme', () => {
  it('explicit light/dark ignore the OS', () => {
    mockMedia(true);
    expect(resolveTheme('light')).toBe('light');
    expect(resolveTheme('dark')).toBe('dark');
  });

  it('system follows prefers-color-scheme', () => {
    mockMedia(true);
    expect(resolveTheme('system')).toBe('dark');
  });

  it('applyTheme sets data-theme and caches it for the pre-paint bootstrap', () => {
    mockMedia(false);
    applyTheme('dark');
    expect(document.documentElement.dataset.theme).toBe('dark');
    expect(window.localStorage.getItem('sv.theme')).toBe('dark');
  });

  it('system reacts to OS changes live; cleanup stops following', () => {
    const m = mockMedia(false);
    const stop = applyTheme('system');
    expect(document.documentElement.dataset.theme).toBe('light');
    m.set(true);
    expect(document.documentElement.dataset.theme).toBe('dark');
    stop();
    expect(m.mql.removeEventListener).toHaveBeenCalled();
  });
});
