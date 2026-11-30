/**
 * Capture submitted logins (TRD §10.5, AppFlow capture sequence). Triggers: `submit` of a form
 * with a password field, click on a submit-like control, Enter in a password field — deduplicated
 * within 1 s. Reads username + password at that moment and hands them to the background, which
 * decides whether to prompt; the C4 banner then asks the user.
 *
 * SECURITY: TRD §12.5 — the origin is the sender's (background side); the password is passed
 * straight into `capture.submitted` and not kept. Only visible fields are read (honeypots skipped).
 */
import type { MessageData, MessagePayload } from '@securevault/shared';
import { containerOf, findUsername, isVisibleField } from './form-detector.js';
import { LOCKED_TOAST, type CaptureUi } from './ui/save-banner.js';

export type CaptureSend = <
  T extends 'capture.submitted' | 'capture.getPending' | 'capture.decision',
>(
  type: T,
  ...payload: undefined extends MessagePayload<T> ? [MessagePayload<T>?] : [MessagePayload<T>]
) => Promise<MessageData<T>>;

export const DEDUPE_MS = 1000;
const BUTTON_TEXT = /^(log ?in|sign ?in|sign ?up|register|create account|continue|next|submit)$/i;

export interface CaptureController {
  /** Show the C4 banner if this tab has a pending capture (e.g. after the login navigated). */
  showPending(): Promise<void>;
  stop(): void;
}

const passwordsIn = (root: ParentNode): HTMLInputElement[] =>
  [...root.querySelectorAll<HTMLInputElement>('input[type=password]')].filter(isVisibleField);

/** Username + password from a container, per TRD §10.2 / §10.5; null if no password typed. */
export function readCredentials(
  container: HTMLElement,
): { username: string; password: string } | null {
  const fields = passwordsIn(container);
  const filled = fields.filter((f) => f.value !== '');
  const first = filled[0];
  if (first === undefined) return null;
  const signup =
    fields.length >= 2 ||
    fields.some((f) => (f.getAttribute('autocomplete') ?? '').includes('new-password'));
  // Signup / change forms: the last non-empty password is the new one.
  const password = signup ? (filled[filled.length - 1] ?? first).value : first.value;
  const username = findUsername(container, fields[0] ?? first)?.value.trim() ?? '';
  return { username, password };
}

/** Container of the password fields a click on `el` would submit, or null. */
function clickContainer(el: Element): HTMLElement | null {
  const control = el.closest<HTMLElement>(
    'button, input[type=submit], input[type=button], input[type=image], [role=button], a',
  );
  if (control === null) return null;
  const form = control.closest('form');
  const submitInForm =
    form !== null &&
    (control.matches('button[type=submit], input[type=submit], input[type=image]') ||
      (control instanceof HTMLButtonElement && control.getAttribute('type') === null));
  if (submitInForm) return form;
  const text = control instanceof HTMLInputElement ? control.value : control.textContent;
  if (!BUTTON_TEXT.test(text.trim())) return null;
  // Button-like control: the closest ancestor that holds a visible password field.
  for (let a = control.parentElement; a !== null; a = a.parentElement) {
    if (passwordsIn(a).length > 0) return a;
    if (a === el.ownerDocument.body) break;
  }
  return null;
}

export function startCapture(deps: {
  doc: Document;
  send: CaptureSend;
  ui: CaptureUi;
  now?: () => number;
}): CaptureController {
  const { doc, send, ui, now = Date.now } = deps;
  let lastSentAt = -Infinity;
  let lockedToastShown = false;

  async function showPending(): Promise<void> {
    let prompt: MessageData<'capture.getPending'>;
    try {
      prompt = await send('capture.getPending');
    } catch {
      return;
    }
    if (prompt === null) return;
    ui.showBanner(prompt, {
      onConfirm: async () => {
        await send('capture.decision', { action: prompt.kind });
      },
      onDismiss: () => {
        void send('capture.decision', { action: 'dismiss' }).catch(() => undefined);
      },
    });
  }

  async function capture(container: HTMLElement | null): Promise<void> {
    if (container === null) return;
    const t = now();
    if (t - lastSentAt < DEDUPE_MS) return; // TRD §10.5: one capture per submit gesture.
    const creds = readCredentials(container);
    if (creds === null) return;
    lastSentAt = t;
    let prompt: MessageData<'capture.submitted'>['prompt'];
    try {
      ({ prompt } = await send('capture.submitted', creds));
    } catch {
      return; // RATE_LIMITED, extension reloading: nothing to show.
    }
    if (prompt === 'locked') {
      if (!lockedToastShown) ui.showToast(LOCKED_TOAST); // AppFlow C4: once.
      lockedToastShown = true;
      return;
    }
    // The page may stay put (SPA, failed login): ask now; a navigation re-asks on the next page.
    if (prompt === 'save' || prompt === 'update') await showPending();
  }

  const onSubmit = (e: Event): void => {
    const form = e.target;
    if (form instanceof HTMLFormElement && form.querySelector('input[type=password]') !== null)
      void capture(form);
  };
  const onClick = (e: MouseEvent): void => {
    const target = e.composedPath()[0];
    if (target instanceof Element) void capture(clickContainer(target));
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    const field = e.target;
    if (e.key !== 'Enter' || !(field instanceof HTMLInputElement) || field.type !== 'password')
      return;
    void capture(containerOf(field) ?? field.form ?? field.parentElement);
  };

  doc.addEventListener('submit', onSubmit, true);
  doc.addEventListener('click', onClick, true);
  doc.addEventListener('keydown', onKeyDown, true);

  return {
    showPending,
    stop() {
      doc.removeEventListener('submit', onSubmit, true);
      doc.removeEventListener('click', onClick, true);
      doc.removeEventListener('keydown', onKeyDown, true);
      ui.destroy();
    },
  };
}
