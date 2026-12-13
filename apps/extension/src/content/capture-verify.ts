/**
 * Did the login / registration / password change succeed? (D-27, TRD §10.5.) A click on Submit
 * proves nothing: the browser may block it (HTML validation), the page may show an error, or the
 * server may re-render the form. This module reads the page — pure DOM, no messaging (TRD §6) —
 * and decides:
 *
 * - **failure** — a new error message (error-styled element, `role=alert`, `aria-invalid` field,
 *   an error heading/title), or (after a navigation) the same kind of form shown again;
 * - **success** — a new success message ("Account created", "Password changed", …), or the
 *   same kind of form no longer on the page, steady for a moment;
 * - **unknown** — neither within the timeout → nothing is offered.
 *
 * It never reads password values; only visible text of message-like elements.
 */
import type { CaptureFormKind } from '@securevault/shared';
import { containerOf, findUsername, isVisibleField } from './form-detector.js';

/** Content side gives up before the background's 15 s verify window closes. */
export const VERIFY_TIMEOUT_MS = 12_000;
export const VERIFY_POLL_MS = 250;
/** A success message / a new page without the form: must hold this long. */
export const SUCCESS_STABLE_MS = 500;
/** Same page, form gone without a message: longer, so a "submitting…" spinner isn't success. */
export const FORM_GONE_STABLE_MS = 1500;

export const SUCCESS_TEXT =
  /\b(account (has been |was )?(successfully )?(created|registered|set up)|registration (was |is )?(successful|complete)|(successfully|now) (registered|signed up|created|changed|updated|reset|logged in|signed in)|password (has been |was )?(successfully )?(changed|updated|reset|saved)|welcome\b|you('| a)re (now )?(signed|logged) in|(signed|logged) in as|thanks?( you)? for (signing up|registering|joining|creating)|verify your email|check your (email|inbox)|(confirmation|verification) (email|link|code) (has been |was )?sent)/i;
/**
 * The part of SUCCESS_TEXT that is never ordinary page copy. "Welcome to …" or "check your email
 * for a code" can sit on the form page itself, so those count only once the form is gone.
 */
const DEFINITE_SUCCESS_TEXT =
  /\b(account (has been |was )?(successfully )?(created|registered|set up)|registration (was |is )?(successful|complete)|successfully|password (has been |was )?(successfully )?(changed|updated|reset|saved))\b/i;
export const FAILURE_TEXT =
  /\b(incorrect|invalid|wrong|failed|failure|error|(does ?n[o']?t|do not|did ?n[o']?t) match|already (exists|registered|taken|in use|used)|is taken|unavailable|too (short|long|weak|common)|must (be|contain|include|have|match)|required|try again|could ?n[o']?t|unable to|not allowed|denied|expired|blocked)\b/i;
const FAILURE_HEADING =
  /\b(error|failed|bad request|forbidden|unauthori[sz]ed|access denied|something went wrong|not found|too many)\b/i;

const ERROR_SELECTOR = [
  '[role=alert]',
  '[aria-live=assertive]',
  '[class*=error]',
  '[class*=Error]',
  '[class*=invalid]',
  '[class*=danger]',
  '[class*=alert]',
  '[id*=error]',
  '[id*=Error]',
].join(',');
const MESSAGE_SELECTOR = [
  'h1',
  'h2',
  'h3',
  'p',
  'li',
  '[role=status]',
  '[role=alert]',
  '[aria-live]',
  '[class*=success]',
  '[class*=Success]',
  '[class*=message]',
  '[class*=notice]',
  '[class*=toast]',
  '[class*=flash]',
].join(',');
const MAX_MESSAGE_CHARS = 300;

// ---------------------------------------------------------------------------
// Form kind (TRD §10.2 + D-27)
// ---------------------------------------------------------------------------

const CURRENT_HINT = /current|old|existing/i;

const tokens = (el: HTMLInputElement): string[] =>
  (el.getAttribute('autocomplete') ?? '').toLowerCase().split(/\s+/).filter(Boolean);

function hint(el: HTMLInputElement): string {
  const labels = [...(el.labels ?? [])].map((l) => l.textContent).join(' ');
  return [el.name, el.id, el.placeholder, el.getAttribute('aria-label') ?? '', labels].join(' ');
}

const USERNAME_HINT = /user|email|login|account|phone|identifier/i;

/**
 * A field that is clearly the account name — not just "the text input before the password"
 * (TRD §10.2 fallback), which on a settings page may be "Full name" or "Display name".
 */
const isUsernameField = (el: HTMLInputElement): boolean =>
  tokens(el).some((t) => t === 'username' || t === 'email') ||
  el.type === 'email' ||
  USERNAME_HINT.test(
    [el.name, el.id, el.placeholder, el.getAttribute('aria-label') ?? ''].join(' '),
  );

const isCurrentField = (el: HTMLInputElement): boolean =>
  tokens(el).includes('current-password') || CURRENT_HINT.test(hint(el));

export const visiblePasswords = (root: ParentNode): HTMLInputElement[] =>
  [...root.querySelectorAll<HTMLInputElement>('input[type=password]')].filter(isVisibleField);

export interface FormFields {
  formKind: CaptureFormKind;
  /** Change forms: the current-password field, if the form has one. */
  current: HTMLInputElement | null;
  /** The new (signup/change) or only (login) password fields. */
  passwords: HTMLInputElement[];
  username: HTMLInputElement | null;
}

/**
 * - `change`: ≥ 2 password fields with a current/old one (or ≥ 3 fields: current, new, confirm),
 *   or a new-password form without a username field (reset / "choose a new password" page);
 * - `signup`: ≥ 2 password fields or `autocomplete="new-password"`;
 * - `login`: otherwise.
 */
export function formFields(container: HTMLElement): FormFields | null {
  const fields = visiblePasswords(container);
  const first = fields[0];
  if (first === undefined) return null;
  const username = findUsername(container, first);
  const isNew = fields.length >= 2 || fields.some((f) => tokens(f).includes('new-password'));
  if (!isNew) return { formKind: 'login', current: null, passwords: [first], username };
  const current =
    fields.length >= 2
      ? (fields.find((f) => !tokens(f).includes('new-password') && isCurrentField(f)) ??
        (fields.length >= 3 ? first : null))
      : null;
  const passwords = fields.filter((f) => f !== current);
  const formKind = current !== null || username === null ? 'change' : 'signup';
  // Change forms: a username only from a field that clearly is one; otherwise the saved account
  // keeps its username (the brief: preserve it unless the user changed it).
  const changeUsername = username !== null && isUsernameField(username) ? username : null;
  return {
    formKind,
    current,
    passwords,
    username: formKind === 'change' ? changeUsername : username,
  };
}

/** Kinds of password forms visible on the page now. */
export function visibleFormKinds(doc: Document): Set<CaptureFormKind> {
  const containers = new Set<HTMLElement>();
  for (const p of visiblePasswords(doc)) {
    const c = containerOf(p) ?? p.form ?? p.parentElement;
    if (c !== null) containers.add(c);
  }
  const kinds = new Set<CaptureFormKind>();
  for (const c of containers) {
    const f = formFields(c);
    if (f !== null) kinds.add(f.formKind);
  }
  return kinds;
}

// ---------------------------------------------------------------------------
// Page signals
// ---------------------------------------------------------------------------

function isShown(el: Element): boolean {
  if (!el.isConnected) return false;
  const view = el.ownerDocument.defaultView;
  for (let a: Element | null = el; a !== null; a = a.parentElement) {
    if (a.hasAttribute('hidden') || a.getAttribute('aria-hidden') === 'true') return false;
    const s = view?.getComputedStyle(a);
    if (s !== undefined && (s.display === 'none' || s.visibility === 'hidden')) return false;
  }
  return true;
}

const text = (el: Element): string => el.textContent.replace(/\s+/g, ' ').trim();

function shownTexts(doc: Document, selector: string): string[] {
  const out: string[] = [];
  for (const el of doc.body.querySelectorAll(selector)) {
    const t = text(el);
    if (t !== '' && t.length <= MAX_MESSAGE_CHARS && isShown(el)) out.push(t);
  }
  return out;
}

export interface PageSignals {
  failures: Set<string>;
  successes: Set<string>;
}

/** Error and success messages visible right now (texts only; never field values). */
export function readSignals(doc: Document): PageSignals {
  const failures = new Set<string>();
  for (const t of shownTexts(doc, ERROR_SELECTOR))
    if (FAILURE_TEXT.test(t) && !SUCCESS_TEXT.test(t)) failures.add(t);
  for (const el of doc.body.querySelectorAll<HTMLElement>('[aria-invalid=true]'))
    if (isShown(el)) failures.add(`aria-invalid:${el.getAttribute('name') ?? el.id}`);
  for (const t of [doc.title, ...shownTexts(doc, 'h1, h2')])
    if (FAILURE_HEADING.test(t)) failures.add(`heading:${t}`);
  const successes = new Set(shownTexts(doc, MESSAGE_SELECTOR).filter((t) => SUCCESS_TEXT.test(t)));
  return { failures, successes };
}

export type Assessment = 'success' | 'failure' | 'pending';

/**
 * One look at the page. `baseline` = the signals at submit time (same page): only messages that
 * appeared since count. `null` = a new page after the submit navigated: everything counts.
 * Returns the stability the verdict needs before it's trusted.
 */
export function assess(
  doc: Document,
  formKind: CaptureFormKind,
  baseline: PageSignals | null,
): { verdict: Assessment; stableMs: number } {
  const now = readSignals(doc);
  const fresh = (s: Set<string>, base: Set<string> | undefined) =>
    [...s].filter((t) => base?.has(t) !== true);
  if (fresh(now.failures, baseline?.failures).length > 0)
    return { verdict: 'failure', stableMs: 0 };
  const formShown = visibleFormKinds(doc).has(formKind);
  const successes = fresh(now.successes, baseline?.successes);
  // Form gone: any success message will do. Form still shown: registration / change pages may
  // keep it and add "Password updated" — only a definite message counts there ("Welcome to …"
  // is page copy); a re-rendered login form with a message is never proof.
  const definite = successes.filter((t) => DEFINITE_SUCCESS_TEXT.test(t));
  if (
    (successes.length > 0 && !formShown) ||
    (definite.length > 0 && formShown && formKind !== 'login')
  )
    return { verdict: 'success', stableMs: SUCCESS_STABLE_MS };
  if (!formShown)
    return {
      verdict: 'success',
      stableMs: baseline === null ? SUCCESS_STABLE_MS : FORM_GONE_STABLE_MS,
    };
  // After a navigation the same form again = the server sent it back (rejected).
  return baseline === null
    ? { verdict: 'failure', stableMs: SUCCESS_STABLE_MS }
    : { verdict: 'pending', stableMs: 0 };
}

export type Outcome = 'success' | 'failure' | 'unknown';

export interface Watch {
  result: Promise<Outcome>;
  cancel(): void;
}

/**
 * Watch the page until `assess` gives a verdict that held for its stability time, or time out
 * (`unknown`). Re-checks on DOM changes and every 250 ms (pages that never stop mutating).
 */
export function watchOutcome(opts: {
  doc: Document;
  formKind: CaptureFormKind;
  baseline: PageSignals | null;
  now?: () => number;
  timeoutMs?: number;
}): Watch {
  const { doc, formKind, baseline, now = Date.now, timeoutMs = VERIFY_TIMEOUT_MS } = opts;
  const started = now();
  let candidate: { verdict: Assessment; since: number } | null = null;
  let settle: (o: Outcome) => void = () => undefined;
  let done = false;
  const result = new Promise<Outcome>((resolve) => {
    settle = resolve;
  });

  const finish = (o: Outcome | null): void => {
    if (done) return;
    done = true;
    observer.disconnect();
    clearInterval(timer);
    if (o !== null) settle(o);
  };
  const check = (): void => {
    if (done) return;
    const t = now();
    const { verdict, stableMs } = assess(doc, formKind, baseline);
    if (candidate?.verdict !== verdict) candidate = { verdict, since: t };
    if (verdict !== 'pending' && t - candidate.since >= stableMs) {
      finish(verdict);
      return;
    }
    if (t - started >= timeoutMs) finish('unknown');
  };

  const observer = new MutationObserver(check);
  observer.observe(doc.documentElement, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: ['hidden', 'style', 'class', 'aria-invalid', 'aria-hidden'],
  });
  const timer = setInterval(check, VERIFY_POLL_MS);
  check();
  return {
    result,
    cancel: () => {
      finish(null);
    },
  };
}
