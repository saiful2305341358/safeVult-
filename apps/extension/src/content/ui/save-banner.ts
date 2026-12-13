/**
 * C4 save / update banner and the "locked" toast (AppFlow §6 C4, UI §8). Fixed top-right card,
 * 360 px. Shows the website URL, username and the password masked, so the user can review what
 * will be stored. `capture.getPending` has no password; only a click on [Show] fetches it
 * (`onReveal`, same origin only — D-27), and [Hide] / closing the banner drops it again.
 */
import type { PendingPrompt } from '@securevault/shared';
import { icon } from './icons.js';

export const SAVED_LABEL = 'Saved ✓';
export const SAVED_CLOSE_MS = 1500;
export const BANNER_AUTO_DISMISS_MS = 30_000;
export const LOCKED_TOAST = "SecureVault is locked — this password wasn't saved.";
export const TOAST_MS = 6000;
export const MASKED_PASSWORD = '••••••••';
const NO_USERNAME = '(no username)';
export const SHOW_LABEL = 'Show';
export const HIDE_LABEL = 'Hide';

export interface BannerHandlers {
  /** Save or Update. Resolves when stored; rejects if it failed. */
  onConfirm: () => Promise<void>;
  /** Not now / ×. */
  onDismiss: () => void;
  /** [Show]: the pending password. Absent → no [Show] (another origin, D-27). */
  onReveal?: () => Promise<string>;
}

export interface CaptureUi {
  showBanner(prompt: PendingPrompt, handlers: BannerHandlers): void;
  hideBanner(): void;
  showToast(message: string): void;
  destroy(): void;
}

function button(doc: Document, label: string, cls: string): HTMLButtonElement {
  const b = doc.createElement('button');
  b.type = 'button';
  b.className = cls;
  b.textContent = label;
  return b;
}

function title(doc: Document, prompt: PendingPrompt): HTMLElement {
  const h = doc.createElement('p');
  h.className = 'sv-banner__title';
  h.id = 'sv-banner-title';
  const strong = (text: string): HTMLElement => {
    const s = doc.createElement('strong');
    s.textContent = text;
    return s;
  };
  if (prompt.kind === 'save') {
    h.append('Save password for ', strong(prompt.host), '?');
  } else {
    h.append(
      'Update saved password for ',
      strong(prompt.username === '' ? NO_USERNAME : prompt.username),
      ' on ',
      strong(prompt.host),
      '?',
    );
  }
  return h;
}

export function createCaptureUi(container: HTMLElement): CaptureUi {
  const doc = container.ownerDocument;
  let banner: { el: HTMLElement; timers: ReturnType<typeof setTimeout>[] } | null = null;
  let toast: { el: HTMLElement; timer: ReturnType<typeof setTimeout> } | null = null;

  const hideBanner = (): void => {
    if (banner === null) return;
    for (const t of banner.timers) clearTimeout(t);
    banner.el.remove();
    banner = null;
  };
  const hideToast = (): void => {
    if (toast === null) return;
    clearTimeout(toast.timer);
    toast.el.remove();
    toast = null;
  };

  return {
    showBanner(prompt, handlers) {
      hideBanner();
      const el = doc.createElement('section');
      el.className = 'sv-banner';
      el.dataset.sv = 'save-banner';
      el.setAttribute('role', 'dialog');
      el.setAttribute('aria-labelledby', 'sv-banner-title');
      el.setAttribute('aria-live', 'polite'); // UI §9.8: announced without moving focus

      const head = doc.createElement('div');
      head.className = 'sv-banner__head';
      const brand = doc.createElement('span');
      brand.className = 'sv-banner__brand';
      brand.append(icon(doc, 'shieldCheck', 20));
      const close = doc.createElement('button');
      close.type = 'button';
      close.className = 'sv-banner__close';
      close.setAttribute('aria-label', 'Close');
      close.append(icon(doc, 'x', 16));
      head.append(brand, title(doc, prompt), close);

      const site = doc.createElement('p');
      site.className = 'sv-banner__line sv-banner__url';
      site.dataset.sv = 'banner-url';
      site.title = prompt.url;
      site.translate = false; // identifiers: no auto-translation
      site.textContent = prompt.url;
      const user = doc.createElement('p');
      user.className = 'sv-banner__line';
      user.textContent = prompt.username === '' ? NO_USERNAME : prompt.username;
      user.translate = prompt.username === '';
      const passRow = doc.createElement('div');
      passRow.className = 'sv-banner__pass';
      const pass = doc.createElement('p');
      pass.className = 'sv-banner__line sv-banner__masked';
      pass.dataset.sv = 'banner-password';
      pass.translate = false;
      const mask = (): void => {
        pass.classList.remove('sv-banner__revealed');
        pass.classList.add('sv-banner__masked');
        pass.setAttribute('aria-label', 'Password hidden');
        pass.textContent = MASKED_PASSWORD;
      };
      mask();
      passRow.append(pass);
      const { onReveal } = handlers;
      if (onReveal !== undefined) {
        const reveal = doc.createElement('button');
        reveal.type = 'button';
        reveal.className = 'sv-banner__reveal';
        const setRevealLabel = (shown: boolean): void => {
          reveal.replaceChildren(
            icon(doc, shown ? 'eyeOff' : 'eye', 14),
            shown ? HIDE_LABEL : SHOW_LABEL,
          );
          reveal.setAttribute('aria-label', shown ? 'Hide password' : 'Show password');
          reveal.setAttribute('aria-pressed', String(shown));
        };
        setRevealLabel(false);
        let shown = false;
        reveal.addEventListener('click', () => {
          if (shown) {
            shown = false;
            mask();
            setRevealLabel(false);
            return;
          }
          reveal.disabled = true;
          reveal.setAttribute('aria-busy', 'true');
          onReveal().then(
            (password) => {
              reveal.disabled = false;
              reveal.removeAttribute('aria-busy');
              if (!reveal.isConnected) return;
              shown = true;
              pass.classList.replace('sv-banner__masked', 'sv-banner__revealed');
              pass.removeAttribute('aria-label');
              pass.textContent = password;
              setRevealLabel(true);
            },
            () => {
              // Expired / refused: nothing to show; keep it masked.
              reveal.remove();
            },
          );
        });
        passRow.append(reveal);
      }

      const actions = doc.createElement('div');
      actions.className = 'sv-banner__actions';
      const confirm = button(
        doc,
        prompt.kind === 'save' ? 'Save' : 'Update',
        'sv-btn sv-btn--primary',
      );
      const notNow = button(doc, 'Not now', 'sv-btn sv-btn--ghost');
      actions.append(confirm, notNow);
      el.append(head, site, user, passRow, actions);
      container.append(el);

      const state = { el, timers: [setTimeout(hideBanner, BANNER_AUTO_DISMISS_MS)] };
      banner = state;
      const dismiss = (): void => {
        hideBanner();
        handlers.onDismiss();
      };
      close.addEventListener('click', dismiss);
      notNow.addEventListener('click', dismiss);
      confirm.addEventListener('click', () => {
        // Loading state (CLAUDE.md UI rule 3): disabled + aria-busy while pending.
        confirm.disabled = true;
        notNow.disabled = true;
        confirm.setAttribute('aria-busy', 'true');
        handlers.onConfirm().then(
          () => {
            if (banner !== state) return;
            for (const t of state.timers) clearTimeout(t);
            const done = doc.createElement('p');
            done.className = 'sv-banner__saved';
            done.setAttribute('role', 'status');
            done.textContent = SAVED_LABEL;
            el.replaceChildren(done);
            state.timers = [setTimeout(hideBanner, SAVED_CLOSE_MS)];
          },
          () => {
            if (banner === state) hideBanner();
          },
        );
      });
    },
    hideBanner,
    showToast(message) {
      hideToast();
      const el = doc.createElement('div');
      el.className = 'sv-toast';
      el.dataset.sv = 'locked-toast';
      el.setAttribute('role', 'status');
      const text = doc.createElement('span');
      text.textContent = message;
      const close = doc.createElement('button');
      close.type = 'button';
      close.className = 'sv-pill__close';
      close.setAttribute('aria-label', 'Dismiss');
      close.append(icon(doc, 'x', 12));
      close.addEventListener('click', hideToast);
      el.append(icon(doc, 'lock', 14), text, close);
      container.append(el);
      toast = { el, timer: setTimeout(hideToast, TOAST_MS) };
    },
    destroy() {
      hideBanner();
      hideToast();
    },
  };
}
