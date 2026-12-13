/**
 * The content widgets live in a CLOSED shadow root (UI §8), which page scripts and Playwright
 * locators can't reach. Tests read it through the DevTools protocol (`DOM.getDocument` with
 * `pierce: true`), the way a user's eyes would: which buttons/rows exist and where they are.
 */
import type { CDPSession, Page } from '@playwright/test';
import { expect } from '@playwright/test';

interface DomNode {
  nodeId: number;
  backendNodeId: number;
  nodeType: number;
  nodeName: string;
  nodeValue: string;
  attributes?: string[];
  children?: DomNode[];
  shadowRoots?: DomNode[];
  contentDocument?: DomNode;
}

export interface ShadowControl {
  /** Accessible-ish name: aria-label, else text content. */
  name: string;
  role: 'button' | 'option';
  backendNodeId: number;
}

const sessions = new WeakMap<Page, Promise<CDPSession>>();
function cdp(page: Page): Promise<CDPSession> {
  let s = sessions.get(page);
  if (s === undefined) {
    s = page.context().newCDPSession(page);
    sessions.set(page, s);
  }
  return s;
}

const attr = (n: DomNode, name: string): string | undefined => {
  const a = n.attributes ?? [];
  const i = a.indexOf(name);
  return i >= 0 && i % 2 === 0 ? a[i + 1] : undefined;
};

function text(n: DomNode): string {
  if (n.nodeType === 3) return n.nodeValue;
  return (n.children ?? []).map(text).join('');
}

/** Buttons and chooser options inside every `<securevault-ui>` host of the top document. */
export async function shadowControls(page: Page): Promise<ShadowControl[]> {
  const session = await cdp(page);
  const { root } = (await session.send('DOM.getDocument', { depth: -1, pierce: true })) as {
    root: DomNode;
  };
  const found: ShadowControl[] = [];
  const walk = (n: DomNode, inHost: boolean): void => {
    const here = inHost || n.nodeName === 'SECUREVAULT-UI';
    if (here && (n.nodeName === 'BUTTON' || attr(n, 'role') === 'option')) {
      found.push({
        name: (attr(n, 'aria-label') ?? text(n)).trim(),
        role: n.nodeName === 'BUTTON' ? 'button' : 'option',
        backendNodeId: n.backendNodeId,
      });
    }
    // Only the top document: iframes (contentDocument) are deliberately not searched.
    for (const c of n.children ?? []) walk(c, here);
    for (const c of n.shadowRoots ?? []) walk(c, here);
  };
  walk(root, false);
  return found;
}

/** All text inside the `<securevault-ui>` hosts (what the user reads), whitespace collapsed. */
export async function shadowText(page: Page): Promise<string> {
  const session = await cdp(page);
  const { root } = (await session.send('DOM.getDocument', { depth: -1, pierce: true })) as {
    root: DomNode;
  };
  const parts: string[] = [];
  const walk = (n: DomNode, inHost: boolean): void => {
    const here = inHost || n.nodeName === 'SECUREVAULT-UI';
    if (here && n.nodeType === 3) parts.push(n.nodeValue);
    if (n.nodeName === 'STYLE') return;
    for (const c of n.children ?? []) walk(c, here);
    for (const c of n.shadowRoots ?? []) walk(c, here);
  };
  walk(root, false);
  return parts.join('').replace(/\s+/g, ' ').trim();
}

export async function shadowNames(page: Page, role: 'button' | 'option'): Promise<string[]> {
  return (await shadowControls(page)).filter((c) => c.role === role).map((c) => c.name);
}

/** Wait until a widget button named `name` is shown (e.g. the fill chip). */
export async function expectShadowButton(page: Page, name: string): Promise<void> {
  await expect.poll(() => shadowNames(page, 'button'), { timeout: 10_000 }).toContain(name);
}

/** Assert no SecureVault widget at all after `settleMs` (page had time to scan + query). */
export async function expectNoWidgets(page: Page, settleMs = 1500): Promise<void> {
  await page.waitForTimeout(settleMs);
  expect(await shadowControls(page)).toEqual([]);
}

export async function clickShadow(page: Page, name: string, role: 'button' | 'option' = 'button') {
  const matches = (await shadowControls(page)).filter((c) => c.role === role && c.name === name);
  expect(matches, `exactly one ${role} "${name}"`).toHaveLength(1);
  const [control] = matches;
  if (control === undefined) return;
  const session = await cdp(page);
  const { model } = (await session.send('DOM.getBoxModel', {
    backendNodeId: control.backendNodeId,
  })) as { model: { content: number[] } };
  const [x1 = 0, y1 = 0, , , x3 = 0, y3 = 0] = model.content;
  await page.mouse.click((x1 + x3) / 2, (y1 + y3) / 2);
}
