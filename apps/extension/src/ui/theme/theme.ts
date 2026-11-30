/**
 * Theme handling for extension pages (UI §1.3): resolve `system|light|dark` to `light|dark`,
 * apply it as `data-theme` on <html>, cache it for the pre-paint bootstrap, and follow the OS
 * setting live while the user's choice is `system`.
 */
import { STORAGE_KEYS, type Theme } from '@securevault/shared';

export type ResolvedTheme = 'light' | 'dark';

const DARK_QUERY = '(prefers-color-scheme: dark)';

function systemTheme(): ResolvedTheme {
  return typeof window.matchMedia === 'function' && window.matchMedia(DARK_QUERY).matches
    ? 'dark'
    : 'light';
}

export function resolveTheme(theme: Theme): ResolvedTheme {
  return theme === 'system' ? systemTheme() : theme;
}

/** Apply now; returns a cleanup that stops following the OS (only needed for `system`). */
export function applyTheme(theme: Theme, root: HTMLElement = document.documentElement): () => void {
  const set = (): void => {
    const resolved = resolveTheme(theme);
    root.dataset.theme = resolved;
    try {
      window.localStorage.setItem(STORAGE_KEYS.pageTheme, resolved);
    } catch {
      // Storage disabled: the bootstrap falls back to prefers-color-scheme.
    }
  };
  set();
  if (theme !== 'system' || typeof window.matchMedia !== 'function') return () => undefined;
  const mql = window.matchMedia(DARK_QUERY);
  mql.addEventListener('change', set);
  return () => {
    mql.removeEventListener('change', set);
  };
}
