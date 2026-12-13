/**
 * Runtime message protocol between popup/dashboard/content scripts and the background service
 * worker (TRD §7). Every payload and every response `data` has a strict zod schema; the
 * background router validates both directions (TRD §12.11).
 */
import { z } from 'zod';
import {
  accountPasswordSchema,
  charCount,
  codeSchema,
  emailSchema,
  itemIdSchema,
  resendPurposeSchema,
  vaultItemDtoSchema,
} from './api.js';
import {
  cookieReportSchema,
  restrictedReportSchema,
  siteRecordSchema,
  siteSummarySchema,
} from './cookies.js';
import { IDLE_TIMEOUT_OPTIONS_MIN, LIMITS, THEMES } from './constants.js';
import { ERROR_CODES, type ErrorCode } from './errors.js';

// ---------------------------------------------------------------------------
// Shared shapes
// ---------------------------------------------------------------------------

/** AppFlow §2. `vault` is "none" exactly when signed out. */
export const sessionStateSchema = z
  .object({
    auth: z.enum(['signed_out', 'signed_in']),
    vault: z.enum(['none', 'no_vault', 'locked', 'unlocked']),
    email: z.string().nullable(),
    lockReason: z.enum(['idle', 'manual', 'browser_restart', 'signed_out']).nullable(),
  })
  .strict();
export type SessionState = z.infer<typeof sessionStateSchema>;

const idleTimeoutSchema = z.union(IDLE_TIMEOUT_OPTIONS_MIN.map((m) => z.literal(m)));

/** `sv.settings.v1` (TRD §5.3). */
export const settingsSchema = z
  .object({
    theme: z.enum(THEMES),
    idleTimeoutMinutes: idleTimeoutSchema,
    trackingPaused: z.boolean(),
  })
  .strict();
export type Settings = z.infer<typeof settingsSchema>;
export const settingsPatchSchema = settingsSchema.partial().strict();
export type SettingsPatch = z.infer<typeof settingsPatchSchema>;

/** Kind of form a capture came from (TRD §10.5, D-27). */
export const captureFormKindSchema = z.enum(['login', 'signup', 'change']);
export type CaptureFormKind = z.infer<typeof captureFormKindSchema>;

/**
 * C4 banner prompt — never contains the password (TRD §7 `capture.getPending`). `verified` is
 * false until the page showed that the login / registration / password change succeeded (D-27);
 * the content script shows the banner only for a verified prompt. `url` is origin + path.
 */
export const pendingPromptSchema = z
  .object({
    kind: z.enum(['save', 'update']),
    host: z.string(),
    url: z.string(),
    username: z.string(),
    formKind: captureFormKindSchema,
    verified: z.boolean(),
  })
  .strict();
export type PendingPrompt = z.infer<typeof pendingPromptSchema>;

const isoDateTime = z.iso.datetime({ offset: true });

/**
 * Decrypted list row (TRD §7 `vault.list`). Passwords are never part of a summary. When the
 * item can't be decrypted, `decryptError` is true and the text fields are empty strings.
 */
export const vaultItemSummarySchema = z
  .object({
    id: itemIdSchema,
    url: z.string(),
    origin: z.string(),
    host: z.string(),
    username: z.string(),
    createdAt: isoDateTime,
    updatedAt: isoDateTime,
    decryptError: z.literal(true).optional(),
  })
  .strict();
export type VaultItemSummary = z.infer<typeof vaultItemSummarySchema>;

export const MASTER_PASSWORD_MAX_CHARS = 1024;
export const MESSAGE_VALIDATION = {
  masterPassword: 'Use at least 12 characters.',
} as const;

/** Master Password: ≥ 12 characters (AppFlow D7); capped to bound KDF input size. Not trimmed. */
export const masterPasswordSchema = z.string().refine(
  (pw) => {
    const n = charCount(pw);
    return n >= LIMITS.masterPasswordMinChars && n <= MASTER_PASSWORD_MAX_CHARS;
  },
  { error: MESSAGE_VALIDATION.masterPassword },
);

/** For unlock/current-password inputs: any non-empty string (a wrong one fails on unwrap). */
const enteredMasterPasswordSchema = z
  .string()
  .min(1)
  .max(MASTER_PASSWORD_MAX_CHARS * 4);

const plainUrlSchema = z.string().trim().min(1).max(LIMITS.urlMaxChars);
const plainUsernameSchema = z
  .string()
  .refine((v) => charCount(v) <= LIMITS.usernameMaxChars, { error: 'Use at most 256 characters.' });
const plainPasswordSchema = z
  .string()
  .min(1)
  .refine((v) => charCount(v) <= LIMITS.passwordMaxChars, { error: 'Use at most 256 characters.' });

/** Dashboard hash route such as `/unlock` or `/passwords/<id>` (no scheme, no host). */
export const dashboardRouteSchema = z
  .string()
  .max(256)
  .regex(/^\/[A-Za-z0-9/_\-?=&.%]*$/);

const empty = z.object({}).strict();
const none = z.undefined();

// ---------------------------------------------------------------------------
// The table (TRD §7): payload + data per message type
// ---------------------------------------------------------------------------

export const MESSAGE_SCHEMAS = {
  'session.getState': { payload: none, data: sessionStateSchema },
  'auth.register': {
    payload: z.object({ email: emailSchema, password: accountPasswordSchema }).strict(),
    data: empty,
  },
  'auth.verifyEmail': {
    payload: z.object({ email: emailSchema, code: codeSchema }).strict(),
    data: sessionStateSchema,
  },
  'auth.resendCode': {
    payload: z.object({ email: emailSchema, purpose: resendPurposeSchema }).strict(),
    data: empty,
  },
  'auth.login': {
    payload: z.object({ email: emailSchema, password: accountPasswordSchema }).strict(),
    data: sessionStateSchema,
  },
  'auth.logout': { payload: none, data: empty },
  'auth.requestPasswordReset': {
    payload: z.object({ email: emailSchema }).strict(),
    data: empty,
  },
  'auth.resetPassword': {
    payload: z
      .object({ email: emailSchema, code: codeSchema, newPassword: accountPasswordSchema })
      .strict(),
    data: empty,
  },
  'auth.deleteAccount': {
    payload: z.object({ password: accountPasswordSchema }).strict(),
    data: empty,
  },
  'vault.setup': {
    payload: z.object({ masterPassword: masterPasswordSchema }).strict(),
    data: z.object({ recoveryKey: z.string() }).strict(),
  },
  'vault.unlock': {
    payload: z.object({ masterPassword: enteredMasterPasswordSchema }).strict(),
    data: sessionStateSchema,
  },
  'vault.lock': { payload: none, data: sessionStateSchema },
  'vault.changeMasterPassword': {
    payload: z
      .object({
        currentMasterPassword: enteredMasterPasswordSchema,
        newMasterPassword: masterPasswordSchema,
      })
      .strict(),
    data: empty,
  },
  'vault.list': {
    payload: none,
    data: z.object({ items: z.array(vaultItemSummarySchema) }).strict(),
  },
  'vault.getItem': {
    payload: z.object({ id: itemIdSchema, reveal: z.boolean() }).strict(),
    data: vaultItemSummarySchema.extend({ password: z.string().optional() }).strict(),
  },
  'vault.getEncrypted': {
    payload: z.object({ id: itemIdSchema }).strict(),
    data: vaultItemDtoSchema,
  },
  'vault.create': {
    payload: z
      .object({
        url: plainUrlSchema,
        username: plainUsernameSchema,
        password: plainPasswordSchema,
        force: z.boolean().optional(),
      })
      .strict(),
    data: vaultItemSummarySchema,
  },
  'vault.update': {
    payload: z
      .object({
        id: itemIdSchema,
        url: plainUrlSchema,
        username: plainUsernameSchema,
        password: plainPasswordSchema,
      })
      .strict(),
    data: vaultItemSummarySchema,
  },
  'vault.delete': { payload: z.object({ id: itemIdSchema }).strict(), data: empty },
  'recovery.start': { payload: none, data: empty },
  'recovery.complete': {
    payload: z
      .object({
        code: codeSchema,
        recoveryKey: z.string().min(1).max(128),
        newMasterPassword: masterPasswordSchema,
      })
      .strict(),
    data: sessionStateSchema,
  },
  'recovery.regenerate': {
    payload: none,
    data: z.object({ recoveryKey: z.string() }).strict(),
  },
  'recovery.status': {
    payload: none,
    data: z.object({ createdAt: isoDateTime, confirmed: z.boolean() }).strict(),
  },
  'recovery.confirm': { payload: none, data: empty },
  'settings.get': { payload: none, data: settingsSchema },
  'settings.update': { payload: settingsPatchSchema, data: settingsSchema },
  'cookies.getForActiveTab': {
    payload: none,
    data: z.union([cookieReportSchema, restrictedReportSchema]),
  },
  'history.list': {
    payload: z.object({ query: z.string().max(256).optional() }).strict(),
    data: z.object({ sites: z.array(siteSummarySchema) }).strict(),
  },
  'history.get': {
    payload: z.object({ site: z.string().min(1).max(256) }).strict(),
    data: siteRecordSchema,
  },
  'history.clear': { payload: none, data: empty },
  'tracking.setPaused': {
    payload: z.object({ paused: z.boolean() }).strict(),
    data: settingsSchema,
  },
  'ui.openDashboard': {
    payload: z.object({ route: dashboardRouteSchema.optional() }).strict(),
    data: empty,
  },
  'autofill.query': {
    payload: none,
    data: z
      .object({
        state: z.enum(['locked', 'none', 'single', 'multiple']),
        accounts: z.array(z.object({ id: itemIdSchema, username: z.string() }).strict()),
      })
      .strict(),
  },
  'autofill.fill': {
    payload: z.object({ itemId: itemIdSchema }).strict(),
    data: z.object({ username: z.string(), password: z.string() }).strict(),
  },
  'capture.submitted': {
    payload: z
      .object({
        username: plainUsernameSchema,
        password: plainPasswordSchema,
        formKind: captureFormKindSchema,
        // Change forms only: identifies which saved account changes (D-27); never stored.
        currentPassword: plainPasswordSchema.optional(),
      })
      .strict(),
    data: z.object({ prompt: z.enum(['save', 'update', 'none', 'locked']) }).strict(),
  },
  'capture.getPending': { payload: none, data: pendingPromptSchema.nullable() },
  'capture.outcome': {
    payload: z.object({ outcome: z.enum(['success', 'failure', 'unknown']) }).strict(),
    data: pendingPromptSchema.nullable(),
  },
  'capture.reveal': { payload: none, data: z.object({ password: z.string() }).strict() },
  'capture.decision': {
    payload: z.object({ action: z.enum(['save', 'update', 'dismiss']) }).strict(),
    data: empty,
  },
} as const satisfies Record<string, { payload: z.ZodType; data: z.ZodType }>;

export type MessageType = keyof typeof MESSAGE_SCHEMAS;
export const MESSAGE_TYPES = Object.keys(MESSAGE_SCHEMAS) as MessageType[];

export type MessagePayload<T extends MessageType> = z.infer<(typeof MESSAGE_SCHEMAS)[T]['payload']>;
export type MessageData<T extends MessageType> = z.infer<(typeof MESSAGE_SCHEMAS)[T]['data']>;

/** Who may send each type (TRD §7 "Sender" column). */
export type SenderClass = 'PAGE' | 'CONTENT';
const PAGE: readonly SenderClass[] = ['PAGE'];
const CONTENT: readonly SenderClass[] = ['CONTENT'];
export const MESSAGE_SENDERS: Record<MessageType, readonly SenderClass[]> = Object.fromEntries(
  MESSAGE_TYPES.map((t) => [
    t,
    t === 'ui.openDashboard'
      ? ['PAGE', 'CONTENT']
      : t.startsWith('autofill.') || t.startsWith('capture.')
        ? CONTENT
        : PAGE,
  ]),
) as Record<MessageType, readonly SenderClass[]>;

/** Broadcast from the background to extension pages on every state transition (AppFlow §2). */
export const SESSION_CHANGED = 'session.changed' as const;
export const sessionChangedSchema = z
  .object({ type: z.literal(SESSION_CHANGED), payload: sessionStateSchema })
  .strict();
export type SessionChangedMessage = z.infer<typeof sessionChangedSchema>;

// ---------------------------------------------------------------------------
// Envelope (TRD §7)
// ---------------------------------------------------------------------------

/** Outer shape only; the payload is validated against `MESSAGE_SCHEMAS[type].payload`. */
export const requestEnvelopeSchema = z
  .object({
    type: z.enum(MESSAGE_TYPES as [MessageType, ...MessageType[]]),
    payload: z.unknown().optional(),
  })
  .strict();
export interface Request<T extends MessageType = MessageType> {
  type: T;
  payload?: MessagePayload<T>;
}

export const errorPayloadSchema = z
  .object({
    code: z.enum(ERROR_CODES as [ErrorCode, ...ErrorCode[]]),
    message: z.string(),
    details: z.unknown().optional(),
  })
  .strict();

export type Response<T> =
  | { ok: true; data: T }
  | { ok: false; error: { code: ErrorCode; message: string; details?: unknown } };

export const responseEnvelopeSchema = z.union([
  z.object({ ok: z.literal(true), data: z.unknown() }).strict(),
  z.object({ ok: z.literal(false), error: errorPayloadSchema }).strict(),
]);

/** Parse a request's payload for its type; throws the zod error on mismatch. */
export function parsePayload<T extends MessageType>(type: T, payload: unknown): MessagePayload<T> {
  return MESSAGE_SCHEMAS[type].payload.parse(payload) as MessagePayload<T>;
}
