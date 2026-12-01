/**
 * Filling page inputs (TRD §10.4, AppFlow C1). Values go through the native `value` setter so
 * framework-controlled inputs (React, Vue) see the change, then `input` + `change` bubble.
 */

/** UI §8 fill highlight: 2 px `--color-accent` (light value; page inputs can't read our tokens). */
export const HIGHLIGHT_OUTLINE = '2px solid #0f766e';
export const HIGHLIGHT_MS = 2000;

/** Set `value` like a user would, so frameworks that track the native setter update state. */
export function setNativeValue(el: HTMLInputElement, value: string): void {
  const valueDescriptor = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value');
  if (valueDescriptor?.set === undefined) el.value = value;
  else valueDescriptor.set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
  el.dispatchEvent(new Event('change', { bubbles: true }));
}

/** Outline a filled field for 2 s, then restore its own inline outline. */
export function highlight(el: HTMLInputElement, ms = HIGHLIGHT_MS): void {
  const prev = { outline: el.style.outline, offset: el.style.outlineOffset };
  el.style.outline = HIGHLIGHT_OUTLINE;
  el.style.outlineOffset = '0px';
  setTimeout(() => {
    el.style.outline = prev.outline;
    el.style.outlineOffset = prev.offset;
  }, ms);
}

/**
 * Fill one field unless the user already typed something else into it.
 * Returns whether the field now holds `value`.
 */
export function fillField(el: HTMLInputElement, value: string): boolean {
  if (el.value !== '' && el.value !== value) return false;
  if (el.value !== value) setNativeValue(el, value);
  highlight(el);
  return true;
}

export interface FillTargets {
  username: HTMLInputElement | null;
  password: HTMLInputElement | null;
}

/**
 * Fill a login (username + password) or an identifier step (username only). The caller drops its
 * reference to `creds` afterwards; nothing here keeps the password.
 */
export function fillLogin(
  targets: FillTargets,
  creds: { username: string; password: string },
): { username: boolean; password: boolean } {
  const result = { username: false, password: false };
  if (targets.username !== null && creds.username !== '') {
    result.username = fillField(targets.username, creds.username);
  }
  if (targets.password !== null) result.password = fillField(targets.password, creds.password);
  return result;
}
