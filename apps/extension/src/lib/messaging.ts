/**
 * Typed runtime messaging for popup, dashboard and content scripts (TRD §6–7). Every call goes
 * through the background router; failures come back as `AppError`s with the same code.
 */
import {
  AppError,
  MESSAGE_SCHEMAS,
  isErrorCode,
  responseEnvelopeSchema,
  sessionChangedSchema,
  type MessageData,
  type MessagePayload,
  type MessageType,
  type SessionState,
} from '@securevault/shared';
import { browser } from 'wxt/browser';

const UNEXPECTED = 'Something went wrong. Please try again.';

type PayloadArg<T extends MessageType> =
  undefined extends MessagePayload<T>
    ? [payload?: MessagePayload<T>]
    : [payload: MessagePayload<T>];

export async function send<T extends MessageType>(
  type: T,
  ...[payload]: PayloadArg<T>
): Promise<MessageData<T>> {
  let raw: unknown;
  try {
    raw = await browser.runtime.sendMessage(payload === undefined ? { type } : { type, payload });
  } catch (cause) {
    // No background listener (e.g. extension reloading).
    throw new AppError('INTERNAL_ERROR', UNEXPECTED, undefined, { cause });
  }
  const res = responseEnvelopeSchema.safeParse(raw);
  if (!res.success) throw new AppError('INTERNAL_ERROR', UNEXPECTED);
  if (!res.data.ok) {
    const { code, message, details } = res.data.error;
    throw new AppError(isErrorCode(code) ? code : 'INTERNAL_ERROR', message, details);
  }
  const data = MESSAGE_SCHEMAS[type].data.safeParse(res.data.data);
  if (!data.success) throw new AppError('INTERNAL_ERROR', UNEXPECTED);
  return data.data as MessageData<T>;
}

/** Subscribe to `session.changed` broadcasts (pages only). Returns an unsubscribe function. */
export function onSessionChanged(callback: (state: SessionState) => void): () => void {
  const listener = (message: unknown): undefined => {
    const parsed = sessionChangedSchema.safeParse(message);
    if (parsed.success) callback(parsed.data.payload);
    return undefined; // never answer: requests are for the background
  };
  browser.runtime.onMessage.addListener(listener);
  return () => {
    browser.runtime.onMessage.removeListener(listener);
  };
}
