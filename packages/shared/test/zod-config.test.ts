// TRD §12.13: no `eval` / `new Function` at runtime — zod runs jitless.
import { z } from 'zod';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createItemBodySchema, MESSAGE_SCHEMAS } from '../src/index.js';

afterEach(() => {
  vi.restoreAllMocks();
});

describe('zod configuration', () => {
  it('is jitless once @securevault/shared is imported', () => {
    expect(z.config().jitless).toBe(true);
  });

  it('parsing object schemas never touches the Function constructor', () => {
    const spy = vi.spyOn(globalThis, 'Function');
    const schema = z.object({ a: z.string(), b: z.number() }).strict();
    for (let i = 0; i < 3; i++) schema.safeParse({ a: 'x', b: i });
    createItemBodySchema.safeParse({});
    MESSAGE_SCHEMAS['vault.create'].payload.safeParse({ url: 'a', username: 'b', password: 'c' });
    expect(spy).not.toHaveBeenCalled();
  });
});
