/**
 * Capture submitted logins, registrations and password changes (TRD §10.5, AppFlow capture
 * sequence, D-27). Triggers: `submit` of a form with a password field, click on a submit-like
 * control, Enter in a password field — deduplicated within 1 s. A form the browser won't submit
 * (HTML validation fails) is ignored. Reads the form kind, username and password at that moment
 * and hands them to the background, which decides whether a prompt is possible; then the page is
 * watched (`capture-verify.ts`) and the C4 banner appears **only after the page showed success**.
 * If the submit navigates, the next page does the check (`showPending`).
 *
 * SECURITY: TRD §12.5 — the origin is the sender's (background side); passwords are passed
 * straight into `capture.submitted` and not kept. Only visible fields are read (honeypots skipped).
 */
import type {
  CaptureFormKind,
  MessageData,
  MessagePayload,
  PendingPrompt,
} from '@securevault/shared';
import {
  readSignals,
  watchOutcome,
  formFields,
  visiblePasswords,
  type Watch,
} from './capture-verify.js';
import { containerOf } from './form-detector.js';
import { LOCKED_TOAST, type CaptureUi } from './ui/save-banner.js';

export type CaptureSend = <
  T extends
    | 'capture.submitted'
    | 'capture.getPending'
    | 'capture.outcome'
    | 'capture.reveal'
    | 'capture.decision',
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

export interface CapturedCredentials {
  username: string;
  password: string;
  formKind: CaptureFormKind;
  currentPassword?: string;
}

/**
 * Form kind, username and password from a container, per TRD §10.2 / §10.5 + D-27; null if no
 * (new) password was typed. Signup / change forms: the last non-empty new password field.
 */
export function readCredentials(container: HTMLElement): CapturedCredentials | null {
  const f = formFields(container);
  if (f === null) return null;
  const password = f.passwords.filter((p) => p.value !== '').at(-1)?.value;
  if (password === undefined) return null;
  const creds: CapturedCredentials = {
    username: f.username?.value.trim() ?? '',
    password,
    formKind: f.formKind,
  };
  if (f.current !== null && f.current.value !== '') creds.currentPassword = f.current.value;
  return creds;
}

/** False if the browser will refuse to submit (HTML constraint validation failed). */
function willSubmit(container: HTMLElement): boolean {
  const form = container instanceof HTMLFormElement ? container : container.closest('form');
  return form === null || form.noValidate || form.checkValidity();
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
    if (visiblePasswords(a).length > 0) return a;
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
  let watching: Watch | null = null;

  function showBanner(prompt: PendingPrompt): void {
    // D-27: [Show] only where the password was typed (the background checks this too).
    const sameOrigin = new URL(prompt.url).origin === doc.location.origin;
    ui.showBanner(prompt, {
      onConfirm: async () => {
        await send('capture.decision', { action: prompt.kind });
      },
      onDismiss: () => {
        void send('capture.decision', { action: 'dismiss' }).catch(() => undefined);
      },
      ...(sameOrigin ? { onReveal: async () => (await send('capture.reveal')).password } : {}),
    });
  }

  /** Watch the page, report the outcome, show the banner if the background verified it. */
  async function verify(
    formKind: CaptureFormKind,
    baseline: ReturnType<typeof readSignals> | null,
  ) {
    watching?.cancel();
    const watch = watchOutcome({ doc, formKind, baseline });
    watching = watch;
    const outcome = await watch.result; // never settles if cancelled (newer submit / stop)
    if (watching === watch) watching = null;
    let prompt: MessageData<'capture.outcome'>;
    try {
      prompt = await send('capture.outcome', { outcome });
    } catch {
      return;
    }
    if (prompt?.verified === true) showBanner(prompt);
  }

  async function showPending(): Promise<void> {
    let prompt: MessageData<'capture.getPending'>;
    try {
      prompt = await send('capture.getPending');
    } catch {
      return;
    }
    if (prompt === null) return;
    if (prompt.verified) {
      showBanner(prompt);
      return;
    }
    // The submit navigated here: this page shows whether it worked (D-27).
    await verify(prompt.formKind, null);
  }

  async function capture(container: HTMLElement | null): Promise<void> {
    if (container === null) return;
    const t = now();
    if (t - lastSentAt < DEDUPE_MS) return; // TRD §10.5: one capture per submit gesture.
    const creds = readCredentials(container);
    if (creds === null) return;
    // D-27: validation failed — the browser won't submit, nothing happened.
    if (!willSubmit(container)) return;
    lastSentAt = t;
    const baseline = readSignals(doc); // before the page reacts to the submit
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
    // Same page (SPA, failed submit): watch it; a navigation re-checks on the next page.
    if (prompt === 'save' || prompt === 'update') await verify(creds.formKind, baseline);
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
      watching?.cancel();
      watching = null;
      doc.removeEventListener('submit', onSubmit, true);
      doc.removeEventListener('click', onClick, true);
      doc.removeEventListener('keydown', onKeyDown, true);
      ui.destroy();
    },
  };
}
