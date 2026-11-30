/** Content-script test helpers: load fixture pages into jsdom and give elements a size. */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

export const FIXTURES = join(import.meta.dirname, '..', 'fixtures');

/** Replace the jsdom document with a fixture page (scripts are not executed). */
export function loadFixture(name: string): void {
  const html = readFileSync(join(FIXTURES, name), 'utf8');
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  document.documentElement.replaceWith(document.importNode(parsed.documentElement, true));
}

/**
 * jsdom has no layout. Approximate `getBoundingClientRect` from computed CSS so the ≥ 4 px
 * visibility rule (TRD §10.1) can be exercised: explicit width/height are used; `auto` → 240×32.
 */
export function installLayoutShim(): void {
  HTMLElement.prototype.getBoundingClientRect = function (this: HTMLElement): DOMRect {
    const cs = getComputedStyle(this);
    const px = (v: string, fallback: number): number => {
      const n = Number.parseFloat(v);
      return Number.isNaN(n) ? fallback : n;
    };
    const width = cs.display === 'none' ? 0 : px(cs.width, 240);
    const height = cs.display === 'none' ? 0 : px(cs.height, 32);
    return {
      x: 0,
      y: 0,
      top: 0,
      left: 0,
      right: width,
      bottom: height,
      width,
      height,
      toJSON: () => ({}),
    };
  };
}
