/**
 * Content-side autofill orchestration (TRD §10, AppFlow C1–C3). User-initiated (D-20): a match
 * shows the fill chip; nothing is filled until the user clicks it or picks an account.
 *
 * SECURITY: TRD §12.4–12.6 — runs only in the top frame of HTTPS (or localhost) pages; never fills
 * signup forms or invisible fields; the password from `autofill.fill` is used once and dropped.
 */
import type { MessageData, MessagePayload, MessageType } from '@securevault/shared';
import { detectLoginForm, isVisibleField, observeForms, type Detection } from './form-detector.js';
import { fillLogin } from './filler.js';
import type { Widgets } from './ui/widgets.js';

export type ContentSend = <T extends 'autofill.query' | 'autofill.fill' | 'ui.openDashboard'>(
  type: T,
  ...payload: undefined extends MessagePayload<T> ? [MessagePayload<T>?] : [MessagePayload<T>]
) => Promise<MessageData<T & MessageType>>;

export const MAX_FILLS = 3;
export const NO_FORMS_TIMEOUT_MS = 60_000;
const LOCAL_HTTP_HOSTS = new Set(['localhost', '127.0.0.1']);

/** SECURITY: TRD §10.1 — HTTPS, or http on localhost / 127.0.0.1. */
export function isEligiblePage(loc: { protocol: string; hostname: string }): boolean {
  return (
    loc.protocol === 'https:' || (loc.protocol === 'http:' && LOCAL_HTTP_HOSTS.has(loc.hostname))
  );
}

type Fillable = Extract<Detection, { kind: 'login' | 'identifier' }>;

interface Current {
  detection: Fillable;
  /** Field the chip / hint is anchored to. */
  anchor: HTMLInputElement;
  accounts: { id: string; username: string }[];
  state: 'locked' | 'none' | 'single' | 'multiple';
  filled: boolean;
}

export interface AutofillController {
  /** Detect and query now (also runs on DOM changes, debounced). */
  scan(): Promise<void>;
  stop(): void;
}

export interface AutofillDeps {
  doc: Document;
  location: { protocol: string; hostname: string };
  send: ContentSend;
  widgets: Widgets;
}

const anchorOf = (d: Fillable): HTMLInputElement =>
  d.kind === 'login' ? (d.username ?? d.password) : d.username;

const sameForm = (a: Fillable, b: Fillable): boolean =>
  a.kind === b.kind &&
  anchorOf(a) === anchorOf(b) &&
  (a.kind !== 'login' || (b.kind === 'login' && a.password === b.password));

export function startAutofill(deps: AutofillDeps): AutofillController {
  const { doc, send, widgets } = deps;
  if (!isEligiblePage(deps.location)) {
    return { scan: () => Promise.resolve(), stop: () => undefined };
  }

  let stopped = false;
  let observing = true;
  let dismissed = false;
  let lockedHintShown = false;
  let fills = 0;
  let foundForms = false;
  let current: Current | null = null;
  let scanning: Promise<void> | null = null;
  let rescan = false;
  const focusCleanups: (() => void)[] = [];

  const stopObserving = observeForms(doc, () => {
    void controller.scan();
  });
  const noFormsTimer = setTimeout(() => {
    if (!foundForms) endObserving();
  }, NO_FORMS_TIMEOUT_MS);

  function endObserving(): void {
    if (!observing) return;
    observing = false;
    stopObserving();
    clearTimeout(noFormsTimer);
  }

  function clearCurrent(): void {
    for (const off of focusCleanups.splice(0)) off();
    widgets.hideChip();
    widgets.hideChooser?.();
    widgets.hideLockedHint?.();
    current = null;
  }

  async function fill(c: Current, itemId: string): Promise<void> {
    widgets.hideChooser?.();
    let result: { username: boolean; password: boolean };
    try {
      // TRD §10.4: the credentials are only ever an argument — no variable keeps the password.
      result = await send('autofill.fill', { itemId }).then((creds) => {
        if (stopped || current !== c) return { username: false, password: false };
        const d = c.detection;
        // SECURITY: TRD §12.6 — re-check visibility at fill time (the page may have changed).
        const visible = (el: HTMLInputElement | null): HTMLInputElement | null =>
          el !== null && isVisibleField(el) ? el : null;
        return fillLogin(
          d.kind === 'login'
            ? { username: visible(d.username), password: visible(d.password) }
            : { username: visible(d.username), password: null },
          creds,
        );
      });
    } catch {
      return; // ORIGIN_MISMATCH / RATE_LIMITED / locked meanwhile: silent (TRD §10.3).
    }
    if (!result.username && !result.password) return;
    c.filled = true;
    widgets.hideChip();
    fills += 1;
    if (fills >= MAX_FILLS) endObserving();
  }

  function activate(c: Current): void {
    if (c.accounts.length === 1) {
      const only = c.accounts[0];
      if (only !== undefined) void fill(c, only.id);
      return;
    }
    openChooser(c);
  }

  function openChooser(c: Current): void {
    if (c.filled || widgets.showChooser === undefined) return;
    widgets.showChooser(c.anchor, c.accounts, (id) => {
      void fill(c, id);
    });
  }

  function watchFocus(c: Current): void {
    const fields =
      c.detection.kind === 'login'
        ? [c.detection.username, c.detection.password]
        : [c.detection.username];
    for (const field of fields) {
      if (field === null) continue;
      const onFocus = (): void => {
        if (current === c && !c.filled && !dismissed) openChooser(c);
      };
      field.addEventListener('focus', onFocus);
      focusCleanups.push(() => {
        field.removeEventListener('focus', onFocus);
      });
    }
  }

  function present(c: Current): void {
    if (c.state === 'locked') {
      if (lockedHintShown || widgets.showLockedHint === undefined) return;
      lockedHintShown = true; // AppFlow C3: once per page load.
      const target = c.detection.kind === 'login' ? c.detection.password : c.anchor;
      widgets.showLockedHint(target, {
        onActivate: () => {
          widgets.hideLockedHint?.();
          void send('ui.openDashboard', { route: '/unlock' }).catch(() => undefined);
        },
        onDismiss: () => widgets.hideLockedHint?.(),
      });
      return;
    }
    if (c.state === 'none' || dismissed) return;
    widgets.showChip(c.anchor, {
      onActivate: () => {
        activate(c);
      },
      onDismiss: () => {
        dismissed = true; // AppFlow C1: × hides the chip for this page.
        widgets.hideChip();
        widgets.hideChooser?.();
      },
    });
    watchFocus(c);
  }

  async function runScan(): Promise<void> {
    const d = detectLoginForm(doc);
    if (d.kind !== 'login' && d.kind !== 'identifier') {
      if (current !== null && !anchorOf(current.detection).isConnected) clearCurrent();
      return;
    }
    foundForms = true;
    if (current !== null && sameForm(current.detection, d)) return;

    let result: MessageData<'autofill.query'>;
    try {
      result = await send('autofill.query');
    } catch {
      return;
    }
    if (stopped) return;
    // The page may have changed while we waited: only act on the form we queried for.
    const now = detectLoginForm(doc);
    if ((now.kind !== 'login' && now.kind !== 'identifier') || !sameForm(now, d)) return;
    clearCurrent();
    current = {
      detection: d,
      anchor: anchorOf(d),
      accounts: result.accounts,
      state: result.state,
      filled: false,
    };
    present(current);
  }

  const controller: AutofillController = {
    async scan() {
      if (stopped) return;
      if (scanning !== null) {
        rescan = true;
        return scanning;
      }
      scanning = (async () => {
        const again = (): boolean => rescan && !stopped;
        do {
          rescan = false;
          await runScan();
        } while (again());
      })();
      try {
        await scanning;
      } finally {
        scanning = null;
      }
    },
    stop() {
      stopped = true;
      endObserving();
      clearCurrent();
      widgets.destroy();
    },
  };
  return controller;
}
