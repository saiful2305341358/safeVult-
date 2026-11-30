/**
 * C2 account chooser (AppFlow §6, UI §8): under the focused field, header "Fill with
 * SecureVault", one 40 px row per username (max 5 visible, then scroll). Focus stays in the page
 * field, so ↑/↓/Enter/Esc are read from the field's keydown. Closes on Esc, outside click, or
 * field blur > 200 ms. Shows usernames only — never a password.
 */
import { fieldRect, follow, keepFocus } from './anchor.js';
import { icon } from './icons.js';

export const CHOOSER_TITLE = 'Fill with SecureVault';
export const NO_USERNAME = '(no username)';
export const CHOOSER_MIN_WIDTH = 260;
export const CHOOSER_GAP = 4;
export const BLUR_CLOSE_MS = 200;

export interface Chooser {
  element: HTMLElement;
  reposition: () => void;
  destroy: () => void;
}

export function createChooser(
  container: HTMLElement,
  field: HTMLInputElement,
  accounts: { id: string; username: string }[],
  handlers: { onPick: (id: string) => void; onClose: () => void },
): Chooser {
  const doc = container.ownerDocument;
  const win = doc.defaultView ?? window;

  const element = doc.createElement('div');
  element.className = 'sv-chooser';
  element.dataset.sv = 'chooser';
  const header = doc.createElement('div');
  header.className = 'sv-chooser__header';
  header.textContent = CHOOSER_TITLE;
  const list = doc.createElement('ul');
  list.className = 'sv-chooser__list';
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', CHOOSER_TITLE);

  let active = -1;
  const rows = accounts.map((account, i) => {
    const row = doc.createElement('li');
    row.className = 'sv-chooser__row';
    row.setAttribute('role', 'option');
    row.setAttribute('aria-selected', 'false');
    row.dataset.id = account.id;
    const name = doc.createElement('span');
    name.className = 'sv-chooser__name';
    name.textContent = account.username === '' ? NO_USERNAME : account.username;
    row.append(icon(doc, 'keyRound', 14), name);
    keepFocus(row);
    row.addEventListener('mouseenter', () => {
      setActive(i);
    });
    row.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
      handlers.onPick(account.id);
    });
    return row;
  });
  list.append(...rows);
  element.append(header, list);
  keepFocus(element);
  container.append(element);

  function setActive(i: number): void {
    active = i;
    rows.forEach((row, j) => {
      row.setAttribute('aria-selected', String(j === i));
      row.classList.toggle('sv-chooser__row--active', j === i);
    });
    const row = rows[i];
    if (row === undefined) return;
    // Keep the active row inside the 5-row scroll window.
    if (row.offsetTop < list.scrollTop) list.scrollTop = row.offsetTop;
    else if (row.offsetTop + row.offsetHeight > list.scrollTop + list.clientHeight)
      list.scrollTop = row.offsetTop + row.offsetHeight - list.clientHeight;
  }

  const onKeyDown = (e: KeyboardEvent): void => {
    const n = rows.length;
    if (e.key === 'ArrowDown') setActive((active + 1) % n);
    else if (e.key === 'ArrowUp') setActive(active <= 0 ? n - 1 : active - 1);
    else if (e.key === 'Enter') {
      const account = accounts[active];
      if (account === undefined) return; // nothing highlighted: let the page handle Enter.
      handlers.onPick(account.id);
    } else if (e.key === 'Escape') handlers.onClose();
    else return;
    e.preventDefault();
    e.stopPropagation();
  };

  let blurTimer: ReturnType<typeof setTimeout> | null = null;
  const onBlur = (): void => {
    // Refocusing the field within 200 ms cancels this (onFocus).
    blurTimer = setTimeout(handlers.onClose, BLUR_CLOSE_MS);
  };
  const onFocus = (): void => {
    if (blurTimer !== null) clearTimeout(blurTimer);
    blurTimer = null;
  };
  // Seen from the document, a click inside a CLOSED shadow root is retargeted to its host: the
  // path never contains `element`, so the host is the boundary of "inside" (it holds only our UI).
  const rootNode = container.getRootNode();
  const boundary = rootNode instanceof ShadowRoot ? rootNode.host : element;
  const onOutside = (e: Event): void => {
    const path = e.composedPath();
    if (!path.includes(boundary) && !path.includes(field)) handlers.onClose();
  };

  field.addEventListener('keydown', onKeyDown, true);
  field.addEventListener('blur', onBlur);
  field.addEventListener('focus', onFocus);
  doc.addEventListener('mousedown', onOutside, true);

  const reposition = (): void => {
    const r = fieldRect(field);
    element.hidden = r === null;
    if (r === null) return;
    element.style.top = `${String(Math.round(r.bottom + CHOOSER_GAP))}px`;
    element.style.left = `${String(Math.round(r.left))}px`;
    element.style.width = `${String(Math.round(Math.max(r.width, CHOOSER_MIN_WIDTH)))}px`;
  };
  const unfollow = follow(win, reposition);

  return {
    element,
    reposition,
    destroy: () => {
      unfollow();
      if (blurTimer !== null) clearTimeout(blurTimer);
      field.removeEventListener('keydown', onKeyDown, true);
      field.removeEventListener('blur', onBlur);
      field.removeEventListener('focus', onFocus);
      doc.removeEventListener('mousedown', onOutside, true);
      element.remove();
    },
  };
}
