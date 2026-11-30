/**
 * In-field pill (UI §8): 24 px tall, anchored inside the right edge of a page input, kept in place
 * on scroll/resize with rAF. Used by the fill chip (C1) and the locked hint (C3).
 */
import { fieldRect, follow, keepFocus } from './anchor.js';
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
    const r = fieldRect(field);
    element.hidden = r === null;
    if (r === null) return;
    const viewportWidth = doc.documentElement.clientWidth || win.innerWidth;
    element.style.top = `${String(Math.round(r.top + (r.height - PILL_HEIGHT) / 2))}px`;
    element.style.right = `${String(Math.max(0, Math.round(viewportWidth - r.right + INSET)))}px`;
  };
  const unfollow = follow(win, reposition);

  return {
    element,
    reposition,
    destroy: () => {
      unfollow();
      element.remove();
    },
  };
}
