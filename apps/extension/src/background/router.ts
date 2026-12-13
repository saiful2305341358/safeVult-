/**
 * Background message router (TRD §6, §7): validates every request, checks the sender class,
 * applies per-tab rate limits, dispatches to a handler, validates the handler's data, and maps
 * every failure to `{ ok: false, error }`. No business logic lives here.
 */
import {
  AppError,
  EXTENSION,
  MESSAGE_SCHEMAS,
  MESSAGE_SENDERS,
  isAppError,
  requestEnvelopeSchema,
  type MessageData,
  type MessagePayload,
  type MessageType,
  type Response,
} from '@securevault/shared';
import type { Browser } from 'wxt/browser';
import { z } from 'zod';

export type MessageSender = Browser.runtime.MessageSender;

/** PAGE = popup/dashboard (extension origin); CONTENT = top-frame content script on http(s). */
export type SenderInfo =
  | { kind: 'PAGE'; tabId: number | null }
  | { kind: 'CONTENT'; tabId: number; origin: string; url: string };

export interface HandlerContext {
  sender: SenderInfo;
}

export type Handler<T extends MessageType> = (
  payload: MessagePayload<T>,
  ctx: HandlerContext,
) => Promise<MessageData<T>>;

export type Handlers = { [T in MessageType]?: Handler<T> };
type AnyHandler = (payload: unknown, ctx: HandlerContext) => Promise<unknown>;

export const INTERNAL_ERROR_MESSAGE = 'Something went wrong. Please try again.';
const FORBIDDEN_MESSAGE = 'This sender may not send that message.';
const RATE_LIMITED_MESSAGE = 'Too many attempts. Try again in a minute.';

/** Per-tab limits inside the router (TRD §7). */
const RATE_LIMITS: Partial<Record<MessageType, number>> = {
  'autofill.fill': EXTENSION.autofillFillsPerMinutePerTab,
  'capture.submitted': EXTENSION.captureSubmitsPerMinutePerTab,
  'capture.outcome': EXTENSION.captureOutcomesPerMinutePerTab,
  'capture.reveal': EXTENSION.captureRevealsPerMinutePerTab,
};
const RATE_WINDOW_MS = 60_000;

/**
 * Classify a sender. SECURITY: TRD §12.5 — the page origin comes only from `sender`
 * (`sender.origin ?? new URL(sender.url).origin`), never from the payload.
 */
export function classifySender(
  sender: MessageSender,
  runtimeId: string,
  extensionBaseUrl: string,
): SenderInfo | null {
  if (sender.id !== runtimeId) return null;
  const url = sender.url;
  if (url === undefined) return null;
  if (url.startsWith(extensionBaseUrl)) {
    return { kind: 'PAGE', tabId: sender.tab?.id ?? null };
  }
  // SECURITY: TRD §12.6 — content messages only from the top frame of an http(s) tab.
  if (sender.tab?.id === undefined || sender.frameId !== 0) return null;
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
  const origin = sender.origin ?? parsed.origin;
  if (origin === 'null' || origin !== parsed.origin) return null;
  return { kind: 'CONTENT', tabId: sender.tab.id, origin, url };
}

function fail(code: AppError['code'], message: string, details?: unknown): Response<never> {
  return {
    ok: false,
    error: details === undefined ? { code, message } : { code, message, details },
  };
}

function validationFailure(err: z.ZodError): Response<never> {
  const flat = z.flattenError(err);
  return fail('VALIDATION_ERROR', 'Some fields are invalid.', {
    fieldErrors: flat.fieldErrors,
    ...(flat.formErrors.length > 0 ? { formErrors: flat.formErrors } : {}),
  });
}

export interface RouterOptions {
  handlers: Handlers;
  runtimeId: string;
  extensionBaseUrl: string;
  now?: () => number;
}

export type Router = (message: unknown, sender: MessageSender) => Promise<Response<unknown>>;

export function createRouter({
  handlers,
  runtimeId,
  extensionBaseUrl,
  now = Date.now,
}: RouterOptions): Router {
  // Cache only (TRD §5.4): a service-worker restart resets the windows, which errs permissive
  // for at most one minute.
  const hits = new Map<string, number[]>();

  function rateLimited(type: MessageType, tabId: number): boolean {
    const limit = RATE_LIMITS[type];
    if (limit === undefined) return false;
    const key = `${type}:${String(tabId)}`;
    const t = now();
    const recent = (hits.get(key) ?? []).filter((at) => t - at < RATE_WINDOW_MS);
    if (recent.length >= limit) {
      hits.set(key, recent);
      return true;
    }
    recent.push(t);
    hits.set(key, recent);
    return false;
  }

  return async function route(message, sender) {
    const envelope = requestEnvelopeSchema.safeParse(message);
    if (!envelope.success) return fail('VALIDATION_ERROR', 'Unknown or malformed message.');
    const type = envelope.data.type;

    const info = classifySender(sender, runtimeId, extensionBaseUrl);
    if (info === null || !MESSAGE_SENDERS[type].includes(info.kind)) {
      return fail('FORBIDDEN', FORBIDDEN_MESSAGE);
    }

    const schemas = MESSAGE_SCHEMAS[type];
    const parsed = schemas.payload.safeParse(envelope.data.payload);
    if (!parsed.success) return validationFailure(parsed.error);

    // SECURITY: TRD §7 — content scripts may only open the unlock screen.
    if (type === 'ui.openDashboard' && info.kind === 'CONTENT') {
      const route = (parsed.data as MessagePayload<'ui.openDashboard'>).route;
      if (route !== '/unlock') return fail('FORBIDDEN', FORBIDDEN_MESSAGE);
    }

    if (info.kind === 'CONTENT' && rateLimited(type, info.tabId)) {
      return fail('RATE_LIMITED', RATE_LIMITED_MESSAGE);
    }

    // Payload and data are checked against the schemas for `type`, so dispatch can be untyped.
    const handler = handlers[type] as AnyHandler | undefined;
    if (handler === undefined) return fail('NOT_FOUND', 'This action is not available.');

    try {
      const data = await handler(parsed.data, { sender: info });
      // Outgoing data is validated too: a handler bug can never leak extra fields (e.g. a
      // password in a summary) — it becomes an INTERNAL_ERROR instead.
      const checked = schemas.data.safeParse(data);
      if (!checked.success) return fail('INTERNAL_ERROR', INTERNAL_ERROR_MESSAGE);
      return { ok: true, data: checked.data };
    } catch (err) {
      if (isAppError(err)) return { ok: false, error: err.toJSON() };
      if (err instanceof z.ZodError) return validationFailure(err);
      return fail('INTERNAL_ERROR', INTERNAL_ERROR_MESSAGE);
    }
  };
}

/**
 * `runtime.onMessage` listener. Uses `sendResponse` + `return true`, which every Chrome version
 * supports for async replies (returning a Promise is only honoured by newer versions).
 * Broadcasts such as `session.changed` are not requests: return false so other listeners can
 * see them.
 */
export function createMessageListener(
  route: Router,
): (message: unknown, sender: MessageSender, sendResponse: (r: unknown) => void) => boolean {
  return (message, sender, sendResponse) => {
    if (
      typeof message === 'object' &&
      message !== null &&
      (message as { type?: unknown }).type === 'session.changed'
    ) {
      return false;
    }
    route(message, sender).then(sendResponse, () => {
      sendResponse(fail('INTERNAL_ERROR', INTERNAL_ERROR_MESSAGE));
    });
    return true;
  };
}
