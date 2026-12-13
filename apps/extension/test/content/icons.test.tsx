// Content widgets draw lucide icons as plain SVG; keep them identical to the installed lucide-react.
import { render } from '@testing-library/react';
import { Eye, EyeOff, KeyRound, Lock, ShieldCheck, X, type LucideIcon } from 'lucide-react';
import { describe, expect, it } from 'vitest';
import { ICONS, icon } from '../../src/content/ui/icons.js';

/** Child shapes of an SVG as [tag, sorted attributes]. */
const shapes = (svg: Element): [string, Record<string, string>][] =>
  [...svg.children].map((c) => [
    c.tagName.toLowerCase(),
    Object.fromEntries([...c.attributes].map((a): [string, string] => [a.name, a.value]).sort()),
  ]);

describe('content icons', () => {
  it.each([
    ['eye', Eye],
    ['eyeOff', EyeOff],
    ['keyRound', KeyRound],
    ['lock', Lock],
    ['shieldCheck', ShieldCheck],
    ['x', X],
  ] as [keyof typeof ICONS, LucideIcon][])('%s matches lucide-react', (name, Component) => {
    const { container } = render(<Component />);
    const reference = container.querySelector('svg');
    if (reference === null) throw new Error('no svg');
    expect(shapes(icon(document, name, 24))).toEqual(shapes(reference));
  });

  it('renders an aria-hidden 24-unit SVG at the requested size', () => {
    const svg = icon(document, 'lock', 14);
    expect(svg.getAttribute('width')).toBe('14');
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24');
    expect(svg.getAttribute('aria-hidden')).toBe('true');
    expect(svg.querySelectorAll('rect, path')).toHaveLength(2);
  });
});
