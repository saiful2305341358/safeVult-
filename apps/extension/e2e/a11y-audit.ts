/**
 * Accessibility audit used by plan step 4.10 (UI §9 checklist, Web Interface Guidelines).
 * - Names come from Chrome's own accessibility tree (CDP `Accessibility.getFullAXTree`).
 * - DOM checks run in the page: no positive tabindex, target size ≥ 24 × 24 px (WCAG 2.5.8,
 *   inline links in running text exempt), text contrast (WCAG 1.4.3: 4.5:1, 3:1 for large text;
 *   disabled controls exempt).
 * - A Tab walk checks every keyboard stop shows a visible focus indicator (UI §4).
 */
import type { Page } from '@playwright/test';

interface AXValue {
  value?: unknown;
}
interface AXNode {
  ignored: boolean;
  role?: AXValue;
  name?: AXValue;
  backendDOMNodeId?: number;
  properties?: { name: string; value: AXValue }[];
}

const NAMED_ROLES = new Set([
  'button',
  'link',
  'textbox',
  'searchbox',
  'checkbox',
  'radio',
  'switch',
  'tab',
  'combobox',
  'option',
  'menuitem',
  'spinbutton',
  'slider',
  'listbox',
  'dialog',
  'alertdialog',
  'img',
]);

async function unnamedControls(page: Page): Promise<string[]> {
  const cdp = await page.context().newCDPSession(page);
  const { nodes } = (await cdp.send('Accessibility.getFullAXTree')) as { nodes: AXNode[] };
  await cdp.detach();
  const out: string[] = [];
  for (const n of nodes) {
    const role = typeof n.role?.value === 'string' ? n.role.value : '';
    if (n.ignored || !NAMED_ROLES.has(role)) continue;
    const name = typeof n.name?.value === 'string' ? n.name.value.trim() : '';
    if (name === '') out.push(`${role} without an accessible name`);
  }
  return out;
}

/** Runs in the page. Returns human-readable issues. */
function domChecks(): string[] {
  const issues: string[] = [];
  const describe = (el: Element): string => {
    const id = el.id === '' ? '' : `#${el.id}`;
    const text = el.textContent.trim().replace(/\s+/g, ' ').slice(0, 40);
    return `<${el.tagName.toLowerCase()}${id}>${text === '' ? '' : ` "${text}"`}`;
  };
  const shown = (el: Element): boolean => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== 'hidden' && cs.display !== 'none';
  };

  for (const el of document.querySelectorAll('[tabindex]')) {
    if (Number(el.getAttribute('tabindex')) > 0)
      issues.push(`positive tabindex on ${describe(el)}`);
  }

  const interactive = document.querySelectorAll(
    'button, a[href], input:not([type=hidden]), select, textarea, [role=button], [role=tab], [role=switch], [role=radio], [role=checkbox], [role=option], [role=menuitem]',
  );
  for (const el of interactive) {
    if (!shown(el)) continue;
    const r = el.getBoundingClientRect();
    if (r.width >= 24 && r.height >= 24) continue;
    // WCAG 2.5.8 exceptions: inline links in a sentence; controls whose label (e.g. a checkbox's
    // wrapping label) provides the target.
    const inlineText = el.tagName === 'A' && getComputedStyle(el).display === 'inline';
    const label = el.closest('label');
    const lr = label?.getBoundingClientRect();
    if (inlineText || (lr !== undefined && lr.width >= 24 && lr.height >= 24)) continue;
    issues.push(
      `target ${String(Math.round(r.width))}×${String(Math.round(r.height))} px < 24 px: ${describe(el)}`,
    );
  }

  const rgba = (s: string): [number, number, number, number] | null => {
    const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+%?))?\)/.exec(s);
    if (m === null) return null;
    const a =
      m[4] === undefined ? 1 : m[4].endsWith('%') ? Number(m[4].slice(0, -1)) / 100 : Number(m[4]);
    return [Number(m[1]), Number(m[2]), Number(m[3]), a];
  };
  const lum = ([r, g, b]: number[]): number => {
    const c = [r, g, b].map((v) => {
      const x = (v ?? 0) / 255;
      return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * (c[0] ?? 0) + 0.7152 * (c[1] ?? 0) + 0.0722 * (c[2] ?? 0);
  };
  const blend = (top: number[], bottom: number[]): number[] => {
    const a = top[3] ?? 1;
    return [0, 1, 2].map((i) => (top[i] ?? 0) * a + (bottom[i] ?? 0) * (1 - a)).concat(1);
  };
  /** Opaque background behind `el` (stops at background images, which we can't judge). */
  const background = (el: Element): number[] | null => {
    const layers: number[][] = [];
    for (let e: Element | null = el; e !== null; e = e.parentElement) {
      const cs = getComputedStyle(e);
      if (cs.backgroundImage !== 'none') return null;
      const c = rgba(cs.backgroundColor);
      if (c !== null && c[3] > 0) {
        layers.push(c);
        if (c[3] >= 1) break;
      }
    }
    let out = [255, 255, 255, 1];
    for (const l of layers.reverse()) out = blend(l, out);
    return out;
  };

  const seen = new Set<string>();
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  for (let t = walker.nextNode(); t !== null; t = walker.nextNode()) {
    const el = t.parentElement;
    if (el === null || (t.textContent ?? '').trim() === '' || !shown(el)) continue;
    if (el.closest('[aria-hidden="true"], .sr-only, [disabled], [aria-disabled="true"]') !== null)
      continue;
    const cs = getComputedStyle(el);
    if (Number(cs.opacity) < 1) continue; // fading in/out (toast animation)
    const fg = rgba(cs.color);
    const bg = background(el);
    if (fg === null || bg === null) continue;
    const front = blend(fg, bg);
    const l1 = lum(front);
    const l2 = lum(bg);
    const ratio = (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
    const size = parseFloat(cs.fontSize);
    const large = size >= 24 || (size >= 18.66 && Number(cs.fontWeight) >= 700);
    const need = large ? 3 : 4.5;
    const key = `${cs.color}|${cs.backgroundColor}|${String(size)}|${(t.textContent ?? '').trim().slice(0, 20)}`;
    if (ratio + 0.005 < need && !seen.has(key)) {
      seen.add(key);
      issues.push(
        `contrast ${ratio.toFixed(2)}:1 < ${String(need)}:1 (${cs.color} on rgb(${bg.slice(0, 3).map(Math.round).join(', ')})): ${describe(el)}`,
      );
    }
  }
  return issues;
}

/** Tab through the page; every stop must show an outline or a box-shadow ring. */
async function focusWalk(page: Page, maxStops = 60): Promise<string[]> {
  const issues: string[] = [];
  await page.evaluate(() => {
    (document.activeElement as HTMLElement | null)?.blur();
  });
  const seen = new Set<string>();
  for (let i = 0; i < maxStops; i++) {
    await page.keyboard.press('Tab');
    const info = await page.evaluate(() => {
      const el = document.activeElement;
      if (el === null || el === document.body) return null;
      const cs = getComputedStyle(el);
      const outline = cs.outlineStyle !== 'none' && parseFloat(cs.outlineWidth) > 0;
      const ring = cs.boxShadow !== 'none' && cs.boxShadow !== '';
      const path: string[] = [];
      for (let e: Element | null = el; e !== null && e !== document.body; e = e.parentElement) {
        path.unshift(
          `${e.tagName}${e.id === '' ? '' : `#${e.id}`}:${String([...(e.parentElement?.children ?? [])].indexOf(e))}`,
        );
      }
      return {
        key: path.join('>'),
        label: `<${el.tagName.toLowerCase()}> "${(el.getAttribute('aria-label') ?? el.textContent).trim().slice(0, 30)}"`,
        visible: outline || ring,
      };
    });
    if (info === null) continue;
    if (seen.has(info.key)) break; // wrapped around
    seen.add(info.key);
    if (!info.visible) issues.push(`no visible focus indicator on ${info.label}`);
  }
  return issues;
}

export async function auditPage(page: Page, label: string, opts: { focus?: boolean } = {}) {
  await page.waitForTimeout(400); // let transitions (fade-ins) finish
  const issues = [...(await unnamedControls(page)), ...(await page.evaluate(domChecks))];
  if (opts.focus !== false) issues.push(...(await focusWalk(page)));
  return issues.map((i) => `${label}: ${i}`);
}
