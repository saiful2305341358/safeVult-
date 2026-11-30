/**
 * In-field pill (UI §8): 24 px tall, anchored inside the right edge of a page input, kept in place
 * on scroll/resize with rAF. Used by the fill chip (C1) and the locked hint (C3).
 */
import { icon, type ICONS } from './icons.js';

export const PILL_HEIGHT = 24;
const INSET = 4;

export interface PillOptions {
  variant: 'fill' | 'locked';
  iconName: keyof typeof ICONS;
  label: string;
  closeLabel: string;
  onActivate: () => void;
  onDismiss: () => void;
}

export interface Pill {
  element: HTMLElement;
  /** Re-read the field position now (tests; scroll/resize do this via rAF). */
  reposition: () => void;
  destroy: () => void;
}

/** Keep the page field focused when the user clicks one of our buttons. */
function keepFocus(button: HTMLElement): void {
  button.addEventListener('mousedown', (e) => {
    e.preventDefault();
  });
}

export function createPill(
  container: HTMLElement,
  field: HTMLInputElement,
  opts: PillOptions,
): Pill {
  const doc = container.ownerDocument;
  const win = doc.defaultView ?? window;

  const element = doc.createElement('div');
  element.className = `sv-pill sv-pill--${opts.variant}`;
  element.dataset.sv = opts.variant === 'fill' ? 'fill-chip' : 'locked-hint';

  const main = doc.createElement('button');
  main.type = 'button';
  main.className = 'sv-pill__main';
  const text = doc.createElement('span');
  text.textContent = opts.label;
  main.append(icon(doc, opts.iconName, 14), text);
  keepFocus(main);
  main.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    opts.onActivate();
  });

  const close = doc.createElement('button');
  close.type = 'button';
  close.className = 'sv-pill__close';
  close.setAttribute('aria-label', opts.closeLabel);
  close.append(icon(doc, 'x', 12));
  keepFocus(close);
  close.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    opts.onDismiss();
  });

  element.append(main, close);
  container.append(element);

  const reposition = (): void => {
    const r = field.getBoundingClientRect();
    if (!field.isConnected || r.width === 0 || r.height === 0) {
      element.hidden = true;
      return;
    }
    element.hidden = false;
    const viewportWidth = doc.documentElement.clientWidth || win.innerWidth;
    element.style.top = `${String(Math.round(r.top + (r.height - PILL_HEIGHT) / 2))}px`;
    element.style.right = `${String(Math.max(0, Math.round(viewportWidth - r.right + INSET)))}px`;
  };

  let frame: number | null = null;
  const schedule = (): void => {
    if (frame !== null) return;
    frame = win.requestAnimationFrame(() => {
      frame = null;
      reposition();
    });
  };
  win.addEventListener('scroll', schedule, { capture: true, passive: true });
  win.addEventListener('resize', schedule, { passive: true });
  reposition();

  return {
    element,
    reposition,
    destroy: () => {
      win.removeEventListener('scroll', schedule, { capture: true });
      win.removeEventListener('resize', schedule);
      if (frame !== null) win.cancelAnimationFrame(frame);
      element.remove();
    },
  };
}
