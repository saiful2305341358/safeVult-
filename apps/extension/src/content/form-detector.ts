/**
 * Login-form detection (TRD §10.1–10.2). Pure DOM reads — no messaging, no storage (TRD §6).
 * SECURITY: TRD §12.6 — only visible, enabled fields count, so hidden honeypot fields, zero-size
 * inputs and anything under `aria-hidden`/`hidden` are never filled.
 */

export type Detection =
  | {
      kind: 'login';
      container: HTMLElement;
      password: HTMLInputElement;
      username: HTMLInputElement | null;
    }
  | {
      kind: 'signup';
      container: HTMLElement;
      passwords: HTMLInputElement[];
      username: HTMLInputElement | null;
    }
  | { kind: 'identifier'; container: HTMLElement; username: HTMLInputElement }
  | { kind: 'none' };

const MIN_SIZE_PX = 4;
const MIN_OPACITY = 0.1;
const USERNAME_HINT = /user|email|login|account|phone|identifier/i;
const IDENTIFIER_HINT = /user|email|login|identifier/i;
const TEXTLIKE = new Set(['text', 'email', 'tel', '']);
const SUBMIT_TEXT = /^(log ?in|sign ?in|sign ?up|register|create account|continue|next|submit)$/i;

/** TRD §10.1 visible field. */
export function isVisibleField(el: HTMLInputElement): boolean {
  if (!el.isConnected || el.disabled || el.readOnly || el.type === 'hidden') return false;
  const rect = el.getBoundingClientRect();
  if (rect.width < MIN_SIZE_PX || rect.height < MIN_SIZE_PX) return false;
  const style = el.ownerDocument.defaultView?.getComputedStyle(el);
  if (style !== undefined) {
    if (style.display === 'none' || style.visibility === 'hidden') return false;
    const opacity = Number.parseFloat(style.opacity);
    if (!Number.isNaN(opacity) && opacity < MIN_OPACITY) return false;
  }
  for (let a: Element | null = el; a !== null; a = a.parentElement) {
    if (a.getAttribute('aria-hidden') === 'true' || a.hasAttribute('hidden')) return false;
    const s = a.ownerDocument.defaultView?.getComputedStyle(a);
    if (s !== undefined && a !== el && (s.display === 'none' || s.visibility === 'hidden'))
      return false;
  }
  return true;
}

export function isSubmitLike(el: Element): boolean {
  if (el instanceof HTMLButtonElement)
    return el.type === 'submit' || el.getAttribute('type') === null;
  if (el instanceof HTMLInputElement) return el.type === 'submit' || el.type === 'image';
  if (el.getAttribute('role') === 'button' || el instanceof HTMLAnchorElement) {
    return SUBMIT_TEXT.test(el.textContent.trim());
  }
  return false;
}

const hasSubmitLike = (root: Element): boolean =>
  [
    ...root.querySelectorAll('button, input[type=submit], input[type=image], [role=button], a'),
  ].some(isSubmitLike);

/** `<form>`, else the closest ancestor that also contains a submit-like control (TRD §10.2). */
export function containerOf(field: HTMLInputElement): HTMLElement | null {
  const form = field.closest('form');
  if (form !== null) return form;
  for (let a = field.parentElement; a !== null; a = a.parentElement) {
    if (hasSubmitLike(a)) return a;
    if (a === field.ownerDocument.body) break;
  }
  return null;
}

const autocompleteTokens = (el: HTMLInputElement): string[] =>
  (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/).filter(Boolean);

const hintText = (el: HTMLInputElement): string =>
  [el.name, el.id, el.placeholder, el.getAttribute('aria-label') ?? ''].join(' ');

/** Username field for a password field (TRD §10.2): autocomplete → name/id/placeholder/label → nearest preceding. */
export function findUsername(
  container: HTMLElement,
  password: HTMLInputElement | null,
): HTMLInputElement | null {
  const candidates = [...container.querySelectorAll('input')].filter(
    (el) =>
      TEXTLIKE.has(el.type) &&
      isVisibleField(el) &&
      (password === null ||
        (el.compareDocumentPosition(password) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0),
  );
  return (
    candidates.find((el) =>
      autocompleteTokens(el).some((t) => t === 'username' || t === 'email'),
    ) ??
    candidates.find((el) => USERNAME_HINT.test(hintText(el))) ??
    candidates.at(-1) ??
    null
  );
}

function classify(container: HTMLElement, passwords: HTMLInputElement[]): Detection {
  const isNew = passwords.some((p) => autocompleteTokens(p).includes('new-password'));
  const first = passwords[0];
  if (first === undefined) return { kind: 'none' };
  if (passwords.length >= 2 || isNew) {
    return { kind: 'signup', container, passwords, username: findUsername(container, first) };
  }
  return { kind: 'login', container, password: first, username: findUsername(container, first) };
}

/**
 * All login / signup / identifier-first forms in the document, in DOM order. The content script
 * fills only `login` (both fields) and `identifier` (username only); `signup` enables capture only.
 */
export function detectForms(doc: Document): Detection[] {
  const visiblePasswords = [
    ...doc.querySelectorAll<HTMLInputElement>('input[type=password]'),
  ].filter(isVisibleField);
  const byContainer = new Map<HTMLElement, HTMLInputElement[]>();
  for (const p of visiblePasswords) {
    const c = containerOf(p);
    if (c === null) continue;
    byContainer.set(c, [...(byContainer.get(c) ?? []), p]);
  }
  const found: Detection[] = [...byContainer.entries()].map(([c, ps]) => classify(c, ps));
  if (found.length > 0) return found;

  // Identifier-first step: no password field, but a username-like field in a form with a submit control.
  for (const form of doc.querySelectorAll('form')) {
    if (!hasSubmitLike(form)) continue;
    const field = [...form.querySelectorAll('input')].find(
      (el) =>
        TEXTLIKE.has(el.type) &&
        isVisibleField(el) &&
        (autocompleteTokens(el).includes('username') ||
          el.type === 'email' ||
          IDENTIFIER_HINT.test(`${el.name} ${el.id}`)),
    );
    if (field !== undefined) found.push({ kind: 'identifier', container: form, username: field });
  }
  return found;
}

/** The first fillable detection (login preferred over identifier), or `none`. */
export function detectLoginForm(doc: Document): Detection {
  const all = detectForms(doc);
  return (
    all.find((d) => d.kind === 'login') ??
    all.find((d) => d.kind === 'identifier') ??
    all[0] ?? { kind: 'none' }
  );
}

/**
 * Re-scan on DOM changes (TRD §10.2): MutationObserver on childList/subtree + type/style/class/
 * hidden attributes, debounced 300 ms. Returns a stop function.
 */
export function observeForms(doc: Document, onChange: () => void, debounceMs = 300): () => void {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const observer = new MutationObserver(() => {
    if (timer !== undefined) clearTimeout(timer);
    timer = setTimeout(onChange, debounceMs);
  });
  observer.observe(doc.documentElement, {
    childList: true,
    subtree: true,
    attributes: true,
    attributeFilter: ['type', 'style', 'class', 'hidden'],
  });
  return () => {
    observer.disconnect();
    if (timer !== undefined) clearTimeout(timer);
  };
}
