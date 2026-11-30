/** In-memory stand-in for the REST API: a route table behind a `fetch` function. */
import { vi } from 'vitest';
import { createApiClient, type ApiClient } from '../../src/background/api-client.js';

export interface FakeRequest {
  method: string;
  path: string;
  body: unknown;
  authorization: string | null;
}

export type FakeReply = { status: number; body?: unknown };
export type FakeRoute = (req: FakeRequest) => FakeReply | Promise<FakeReply>;

export const BASE = 'http://localhost:8080/api/v1';

export function apiError(
  status: number,
  code: string,
  message = code,
  details?: unknown,
): FakeReply {
  return {
    status,
    body: { error: details === undefined ? { code, message } : { code, message, details } },
  };
}

export interface FakeApi {
  client: ApiClient;
  calls: FakeRequest[];
  fetchImpl: ReturnType<typeof vi.fn<typeof fetch>>;
  /** Replace or add a route ("POST /auth/login"). */
  on(route: string, handler: FakeRoute): void;
  /** Make every request fail like an offline network. */
  offline(on?: boolean): void;
}

export function fakeApi(routes: Record<string, FakeRoute> = {}): FakeApi {
  const table = new Map(Object.entries(routes));
  const calls: FakeRequest[] = [];
  let isOffline = false;
  const fetchImpl = vi.fn<typeof fetch>((input, init) => {
    if (isOffline) return Promise.reject(new TypeError('Failed to fetch'));
    const url = new URL(input instanceof Request ? input.url : input.toString());
    const path = url.pathname.replace(/^\/api\/v1/, '');
    const method = init?.method ?? 'GET';
    const headers = (init?.headers ?? {}) as Record<string, string>;
    const req: FakeRequest = {
      method,
      path,
      body: typeof init?.body === 'string' ? (JSON.parse(init.body) as unknown) : undefined,
      authorization: headers.Authorization ?? null,
    };
    calls.push(req);
    const key = [...table.keys()].find((k) => {
      const [m, p] = k.split(' ');
      if (m !== method || p === undefined) return false;
      const re = new RegExp(`^${p.replace(/:[a-zA-Z]+/g, '[^/]+')}$`);
      return re.test(path);
    });
    const handler = key === undefined ? undefined : table.get(key);
    if (handler === undefined) return Promise.resolve(new Response(null, { status: 404 }));
    return Promise.resolve(handler(req)).then(
      (reply) =>
        new Response(reply.body === undefined ? null : JSON.stringify(reply.body), {
          status: reply.status,
          headers: { 'Content-Type': 'application/json' },
        }),
    );
  });
  return {
    client: createApiClient({ baseUrl: BASE, fetchImpl }),
    calls,
    fetchImpl,
    on: (route, handler) => {
      table.set(route, handler);
    },
    offline: (on = true) => {
      isOffline = on;
    },
  };
}
