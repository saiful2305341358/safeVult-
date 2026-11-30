/** Keep a fixed-position widget next to a page field: re-run `update` on scroll/resize via rAF. */
export function follow(win: Window, update: () => void): () => void {
  let frame: number | null = null;
  const schedule = (): void => {
    if (frame !== null) return;
    frame = win.requestAnimationFrame(() => {
      frame = null;
      update();
    });
  };
  win.addEventListener('scroll', schedule, { capture: true, passive: true });
  win.addEventListener('resize', schedule, { passive: true });
  update();
  return () => {
    win.removeEventListener('scroll', schedule, { capture: true });
    win.removeEventListener('resize', schedule);
    if (frame !== null) win.cancelAnimationFrame(frame);
  };
}

/** Field is gone or collapsed: hide the widget instead of floating at 0,0. */
export function fieldRect(field: HTMLElement): DOMRect | null {
  const r = field.getBoundingClientRect();
  return !field.isConnected || r.width === 0 || r.height === 0 ? null : r;
}

/** Stop the page field losing focus when the user clicks inside our widget. */
export function keepFocus(el: HTMLElement): void {
  el.addEventListener('mousedown', (e) => {
    e.preventDefault();
  });
}
