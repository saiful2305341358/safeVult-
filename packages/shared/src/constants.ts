/**
 * Fixed values shared by the API, the extension, and the crypto package.
 * Every value is copied from the spec docs; the comment names the source section.
 * Change a value here only together with its spec (and a TRD §16 decision-log row).
 */

/** REST API base path (TRD §8). */
export const API_BASE_PATH = '/api/v1';

// ---------------------------------------------------------------------------
// Cryptography (TRD §9.1–9.3) — do not change.
// ---------------------------------------------------------------------------

export const CRYPTO = {
  /** AES-256-GCM key length in bytes (DEK, KEK, Recovery KEK). */
  keyBytes: 32,
  /** AES-GCM IV length in bytes (96 bits). */
  ivBytes: 12,
  /** AES-GCM authentication tag length in bytes. */
  tagBytes: 16,
  /** KDF and recovery salts, in bytes. */
  saltBytes: 16,
  /** Wrapped DEK ciphertext length: 32-byte DEK + 16-byte tag. */
  wrappedDekBytes: 48,
  /** Recovery Key secret (128 bits) and its SHA-256 checksum prefix. */
  recoverySecretBytes: 16,
  recoveryChecksumBytes: 4,
  /** Recovery Key display: 32 Crockford Base32 chars in 8 groups of 4. */
  recoveryKeyChars: 32,
  recoveryKeyGroupSize: 4,
} as const;

export const KDF_ARGON2ID = {
  algorithm: 'argon2id',
  memoryKiB: 65536,
  iterations: 3,
  parallelism: 1,
} as const;

export const KDF_PBKDF2 = {
  algorithm: 'pbkdf2-sha256',
  iterations: 600_000,
} as const;

/** Additional-authenticated-data prefixes and HKDF info (TRD §9.1). */
export const AAD = {
  /** + `{userId}` */
  dekPrefix: 'securevault:dek:v1:',
  /** + `{userId}` */
  dekRecoveryPrefix: 'securevault:dek-recovery:v1:',
  /** + `{itemId}:{field}` */
  itemPrefix: 'securevault:item:v1:',
  /** HKDF-SHA256 `info` for the Recovery KEK. */
  recoveryKekInfo: 'securevault:recovery-kek:v1',
} as const;

export const ITEM_FIELDS = ['url', 'username', 'password'] as const;
export type ItemField = (typeof ITEM_FIELDS)[number];

// ---------------------------------------------------------------------------
// Validation limits (TRD §8.2, 05_Schema §3, PRD §5).
// ---------------------------------------------------------------------------

export const LIMITS = {
  emailMaxChars: 254,
  accountPasswordMinChars: 8,
  accountPasswordMaxChars: 64,
  /** bcrypt only uses the first 72 bytes of input (TRD §16 D-06). */
  accountPasswordMaxBytes: 72,
  masterPasswordMinChars: 12,
  codeDigits: 6,
  urlMaxChars: 2048,
  usernameMaxChars: 256,
  passwordMaxChars: 256,
  urlCiphertextMaxBytes: 8208,
  usernameCiphertextMaxBytes: 1040,
  passwordCiphertextMaxBytes: 1040,
  ciphertextMinBytes: 16,
  maxItemsPerUser: 5000,
  requestBodyMaxBytes: 64 * 1024,
  generatorMinLength: 8,
  generatorMaxLength: 64,
  generatorDefaultLength: 20,
} as const;

// ---------------------------------------------------------------------------
// Server-side auth timings and thresholds (TRD §8.4).
// ---------------------------------------------------------------------------

const MINUTE_MS = 60_000;
const DAY_MS = 24 * 60 * MINUTE_MS;

export const AUTH = {
  bcryptCost: 12,
  sessionTokenBytes: 32,
  sessionLifetimeMs: 30 * DAY_MS,
  sessionTouchIntervalMs: 10 * MINUTE_MS,
  codeLifetimeMs: 10 * MINUTE_MS,
  codeMaxAttempts: 5,
  codeResendCooldownMs: 60_000,
  recoveryGrantBytes: 32,
  recoveryGrantLifetimeMs: 10 * MINUTE_MS,
  lockoutThreshold: 10,
  lockoutDurationMs: 15 * MINUTE_MS,
  rateLimitGlobalPerMinute: 300,
  rateLimitAuthPer15Min: 20,
} as const;

export const EMAIL_CODE_PURPOSES = ['verify_email', 'reset_password', 'recover_vault'] as const;
export type EmailCodePurpose = (typeof EMAIL_CODE_PURPOSES)[number];

// ---------------------------------------------------------------------------
// Extension behaviour (TRD §5.4, §7, §10, §11; AppFlow §6).
// ---------------------------------------------------------------------------

/** Auto-lock choices in minutes; 0 = only when the browser closes (TRD §5.3). */
export const IDLE_TIMEOUT_OPTIONS_MIN = [5, 15, 30, 60, 0] as const;
export type IdleTimeoutMinutes = (typeof IDLE_TIMEOUT_OPTIONS_MIN)[number];
export const DEFAULT_IDLE_TIMEOUT_MIN: IdleTimeoutMinutes = 30;

export const THEMES = ['system', 'light', 'dark'] as const;
export type Theme = (typeof THEMES)[number];

export const EXTENSION = {
  apiTimeoutMs: 10_000,
  pendingCaptureLifetimeMs: 120_000,
  /** A capture must be verified successful within this time of the submit, else dropped (D-27). */
  captureVerifyWindowMs: 15_000,
  saveBannerAutoDismissMs: 30_000,
  clipboardClearMs: 60_000,
  autofillHighlightMs: 2_000,
  formDetectDebounceMs: 300,
  autofillFillsPerMinutePerTab: 10,
  captureSubmitsPerMinutePerTab: 10,
  captureOutcomesPerMinutePerTab: 10,
  captureRevealsPerMinutePerTab: 10,
} as const;

export const COOKIE_TRACKER = {
  historyRetentionMs: 30 * DAY_MS,
  maxSites: 500,
  maxCookiesPerSite: 500,
  maxThirdPartySitesPerVisit: 50,
  maxHostsPerTab: 200,
  snapshotDebounceMs: 2_000,
} as const;

// ---------------------------------------------------------------------------
// Storage keys and alarms (TRD §5.3–5.4). Never use chrome.storage.sync.
// ---------------------------------------------------------------------------

export const STORAGE_KEYS = {
  local: {
    auth: 'sv.auth.v1',
    settings: 'sv.settings.v1',
    history: 'sv.history.v1',
    recoveryConfirmed: 'sv.recoveryConfirmed.v1',
  },
  session: {
    vault: 'sv.vault.v1',
    vaultCache: 'sv.vaultCache.v1',
    tabs: 'sv.tabs.v1',
    capture: 'sv.capture.v1',
    /** Last lock reason (TRD §16 D-16). */
    lock: 'sv.lock.v1',
  },
  /** Page `localStorage` key used only for the pre-paint theme cache. */
  pageTheme: 'sv.theme',
} as const;

export const ALARMS = {
  idleCheck: 'sv-idle',
  historyPrune: 'sv-history-prune',
} as const;
