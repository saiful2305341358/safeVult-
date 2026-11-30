/**
 * The only HTTP client in the extension (TRD §6): base URL from the build, Bearer token from
 * `sv.auth.v1`, 10 s timeout, JSON in/out, API error JSON → `AppError` with the same code,
 * and an authenticated 401 → local sign-out. Bodies are never logged.
 */
import { AppError, EXTENSION, isApiErrorCode } from '@securevault/shared';
import { z } from 'zod';
import { resolveApiBaseUrl } from '../../scripts/api-base-url.js';
import { clearAccountSession } from './session-state.js';
import { readAuth } from './storage.js';

export const NETWORK_ERROR_MESSAGE =
  "Can't reach the SecureVault server. Check your connection and try again.";
export const UNEXPECTED_MESSAGE = 'Something went wrong. Please try again.';
export const SESSION_ENDED_MESSAGE = 'Your session ended. Please log in again.';

type Method = 'GET' | 'POST' | 'PUT' | 'DELETE';

export interface RequestOptions<T> {
  body?: unknown;
  /** Validates the success body; omit for 202/204 responses. */
  schema?: z.ZodType<T>;
  /** Send the Bearer token (default true). */
  auth?: boolean;
}

export interface ApiClient {
  request<T = undefined>(method: Method, path: string, options?: RequestOptions<T>): Promise<T>;
}

export interface ApiClientOptions {
  baseUrl: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  getToken?: () => Promise<string | null>;
  /** Called after an authenticated request gets 401. */
  onUnauthorized?: () => Promise<unknown>;
}

const errorBodySchema = z.object({
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown().optional() }),
});

export function apiBaseUrlFromEnv(): string {
  const raw: unknown = import.meta.env.WXT_API_BASE_URL;
  // SECURITY: TRD §12.12 — the same HTTPS-only guard as the build.
  return resolveApiBaseUrl(typeof raw === 'string' ? raw : undefined);
}

export function createApiClient({
  baseUrl,
  fetchImpl = (input, init) => globalThis.fetch(input, init),
  timeoutMs = EXTENSION.apiTimeoutMs,
  getToken = async () => (await readAuth())?.token ?? null,
  onUnauthorized = clearAccountSession,
}: ApiClientOptions): ApiClient {
  return {
    async request<T>(method: Method, path: string, options: RequestOptions<T> = {}): Promise<T> {
      const { body, schema, auth = true } = options;
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (body !== undefined) headers['Content-Type'] = 'application/json';
      const token = auth ? await getToken() : null;
      if (auth && token === null) {
        await onUnauthorized();
        throw new AppError('UNAUTHORIZED', SESSION_ENDED_MESSAGE);
      }
      if (token !== null) headers.Authorization = `Bearer ${token}`;

      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort();
      }, timeoutMs);
      let res: Response;
      try {
        res = await fetchImpl(`${baseUrl}${path}`, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: controller.signal,
          credentials: 'omit',
          cache: 'no-store',
        });
      } catch (cause) {
        throw new AppError('NETWORK_ERROR', NETWORK_ERROR_MESSAGE, undefined, { cause });
      } finally {
        clearTimeout(timer);
      }

      if (!res.ok) {
        const parsed = errorBodySchema.safeParse(await res.json().catch(() => null));
        // An authenticated 401 ends the session — except INVALID_CREDENTIALS, which is a wrong
        // re-entered password (DELETE /me), not a dead token.
        const code = parsed.success ? parsed.data.error.code : null;
        if (res.status === 401 && token !== null && code !== 'INVALID_CREDENTIALS') {
          await onUnauthorized();
          throw new AppError('UNAUTHORIZED', SESSION_ENDED_MESSAGE);
        }
        if (parsed.success && isApiErrorCode(parsed.data.error.code)) {
          const { code, message, details } = parsed.data.error;
          throw new AppError(code, message, details);
        }
        throw new AppError('INTERNAL_ERROR', UNEXPECTED_MESSAGE);
      }

      if (schema === undefined) return undefined as T;
      const json: unknown = await res.json().catch(() => undefined);
      const data = schema.safeParse(json);
      if (!data.success) throw new AppError('INTERNAL_ERROR', UNEXPECTED_MESSAGE);
      return data.data;
    },
  };
}
