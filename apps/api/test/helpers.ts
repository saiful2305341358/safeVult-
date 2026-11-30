import { randomBytes, randomUUID } from 'node:crypto';
import { Writable } from 'node:stream';
import type { Express, Router } from 'express';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { loadConfig, type Config } from '../src/config.js';
import { createPool, type Pool } from '../src/db/pool.js';
import { withUserTx } from '../src/db/tx.js';
import type { Mailer, OutgoingMail } from '../src/email/mailer.js';
import type { Clock } from '../src/lib/time.js';
import { generateToken, hashToken } from '../src/lib/tokens.js';
import { createLogger, type Logger } from '../src/logger.js';

/** A valid test configuration pointing at the test database (app role). */
export function testConfig(overrides: Record<string, string> = {}): Config {
  return loadConfig({
    NODE_ENV: 'test',
    DATABASE_URL:
      process.env.TEST_DATABASE_URL ??
      'postgres://securevault_app:devpass@localhost:5432/securevault_test',
    CODE_PEPPER: 'a'.repeat(64),
    LOG_LEVEL: 'info',
    ...overrides,
  });
}

/** Logger that records every emitted log line as parsed JSON. */
export function captureLogger(config: Config = testConfig()): {
  logger: Logger;
  lines: () => Record<string, unknown>[];
  raw: () => string;
} {
  const chunks: string[] = [];
  const sink = new Writable({
    write(chunk: Buffer, _enc, cb) {
      chunks.push(chunk.toString('utf8'));
      cb();
    },
  });
  const logger = createLogger(config, sink);
  const raw = (): string => chunks.join('');
  return {
    logger,
    raw,
    lines: () =>
      raw()
        .split('\n')
        .filter((l) => l.trim() !== '')
        .map((l) => JSON.parse(l) as Record<string, unknown>),
  };
}

// ---------- clock ----------

/** Clock pinned to a start time; tests move it with `advance` / `set`. */
export interface FixedClock extends Clock {
  advance(ms: number): void;
  set(at: Date | string): void;
}

export function fixedClock(start: Date | string = '2026-01-01T00:00:00.000Z'): FixedClock {
  let current = new Date(start).getTime();
  if (Number.isNaN(current)) throw new Error(`Invalid clock start: ${String(start)}`);
  return {
    now: () => new Date(current),
    advance: (ms) => {
      current += ms;
    },
    set: (at) => {
      current = new Date(at).getTime();
    },
  };
}

// ---------- mail ----------

/** In-memory mail transport: records every message instead of sending it. */
export interface MemoryMailer extends Mailer {
  readonly outbox: readonly OutgoingMail[];
  /** Messages sent to `to`, oldest first. */
  to(address: string): OutgoingMail[];
  clear(): void;
}

export function memoryMailer(): MemoryMailer {
  const outbox: OutgoingMail[] = [];
  return {
    outbox,
    send: (mail) => {
      outbox.push({ ...mail });
      return Promise.resolve();
    },
    to: (address) => outbox.filter((m) => m.to === address),
    clear: () => {
      outbox.length = 0;
    },
  };
}

// ---------- database ----------

/** Every application table (not `pgmigrations`). */
const APP_TABLES = [
  'vault_items',
  'vault_keys',
  'recovery_grants',
  'sessions',
  'email_codes',
  'users',
] as const;

/**
 * Empty all application tables in the test database. Uses the **owner** role: the app role
 * can't TRUNCATE, and RLS would hide other users' vault rows from it.
 */
export async function resetDb(): Promise<void> {
  const url = process.env.TEST_DATABASE_MIGRATION_URL;
  if (url === undefined || url === '') throw new Error('TEST_DATABASE_MIGRATION_URL is not set.');
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    await client.query(`TRUNCATE ${APP_TABLES.join(', ')} CASCADE`);
  } finally {
    await client.end();
  }
}

/** Pool on the test database as the app role (RLS enforced), like the running API. */
export function testPool(options: { max?: number } = {}): Pool {
  return createPool({ connectionString: testConfig().DATABASE_URL, ...options });
}

// ---------- app ----------

export interface TestDeps {
  config: Config;
  logger: Logger;
  pool: Pool;
  clock: FixedClock;
  mailer: MemoryMailer;
}

export interface TestApp extends TestDeps {
  app: Express;
  /** Captured log lines (JSON). */
  logs: () => Record<string, unknown>[];
  /** Raw captured log output, for "never logged" assertions. */
  rawLogs: () => string;
  /** Close the database pool; call in `afterAll`. */
  close: () => Promise<void>;
}

export interface CreateTestAppOptions {
  /** Start time of the fixed clock. */
  now?: Date | string;
  config?: Record<string, string>;
  /** Build feature routers from the shared deps; mounted under `/api/v1`. */
  routers?: (deps: TestDeps) => Router[];
  /** Rate limits are off in tests unless a test turns them on (plan step 1.7). */
  rateLimit?: boolean;
}

/** App wired to the test database, an in-memory mailer, a fixed clock, and a captured log. */
export function createTestApp(options: CreateTestAppOptions = {}): TestApp {
  const config = testConfig(options.config);
  const capture = captureLogger(config);
  const deps: TestDeps = {
    config,
    logger: capture.logger,
    pool: createPool({ connectionString: config.DATABASE_URL, logger: capture.logger }),
    clock: fixedClock(options.now),
    mailer: memoryMailer(),
  };
  const app = createApp({
    config,
    logger: deps.logger,
    routers: options.routers?.(deps) ?? [],
    rateLimit: { enabled: options.rateLimit ?? false },
  });
  return {
    ...deps,
    app,
    logs: capture.lines,
    rawLogs: capture.raw,
    close: () => deps.pool.end(),
  };
}

// ---------- auth fixtures ----------

/** Satisfies the users_password_hash_fmt CHECK; not a real password hash. */
export const FAKE_PASSWORD_HASH = `$2b$12$${'a'.repeat(53)}`;

/** Insert a user directly (app role). Verified unless `verified: false`. */
export async function insertUser(
  pool: Pool,
  email: string,
  { verified = true, createdAt }: { verified?: boolean; createdAt?: Date } = {},
): Promise<string> {
  const at = createdAt ?? new Date();
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO users (email, password_hash, email_verified_at, created_at, updated_at)
     VALUES ($1, $2, $3, $4, $4) RETURNING id`,
    [email, FAKE_PASSWORD_HASH, verified ? at : null, at],
  );
  const id = rows[0]?.id;
  if (id === undefined) throw new Error('user not created');
  return id;
}

export interface SessionFixture {
  token: string;
  sessionId: string;
}

/**
 * Insert a session row for `userId` and return its plaintext token. Defaults: a live 30-day
 * session created at `now`.
 */
export async function insertSession(
  pool: Pool,
  userId: string,
  now: Date,
  overrides: { createdAt?: Date; expiresAt?: Date; lastUsedAt?: Date; revokedAt?: Date } = {},
): Promise<SessionFixture> {
  const token = generateToken();
  const createdAt = overrides.createdAt ?? now;
  const expiresAt = overrides.expiresAt ?? new Date(createdAt.getTime() + 30 * 24 * 3_600_000);
  const { rows } = await pool.query<{ id: string }>(
    `INSERT INTO sessions (user_id, token_hash, created_at, last_used_at, expires_at, revoked_at)
     VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
    [
      userId,
      hashToken(token),
      createdAt,
      overrides.lastUsedAt ?? createdAt,
      expiresAt,
      overrides.revokedAt ?? null,
    ],
  );
  const sessionId = rows[0]?.id;
  if (sessionId === undefined) throw new Error('session not created');
  return { token, sessionId };
}

// ---------- vault fixtures (random ciphertext, inserted under the owner's RLS scope) ----------

/** Insert a vault_keys row for `userId`. */
export async function insertVaultKeys(pool: Pool, userId: string): Promise<void> {
  await withUserTx(pool, userId, async (c) => {
    await c.query(
      `INSERT INTO vault_keys
         (user_id, kdf_algorithm, kdf_params, kdf_salt, wrapped_dek_iv, wrapped_dek_ct,
          recovery_salt, recovery_wrapped_dek_iv, recovery_wrapped_dek_ct)
       VALUES ($1, 'argon2id', '{"memoryKiB": 65536, "iterations": 3, "parallelism": 1}',
               $2, $3, $4, $5, $6, $7)`,
      [
        userId,
        randomBytes(16),
        randomBytes(12),
        randomBytes(48),
        randomBytes(16),
        randomBytes(12),
        randomBytes(48),
      ],
    );
  });
}

/** Insert one vault_items row for `userId`; returns its id. */
export async function insertVaultItem(pool: Pool, userId: string): Promise<string> {
  const id = randomUUID();
  await withUserTx(pool, userId, async (c) => {
    await c.query(
      `INSERT INTO vault_items
         (id, user_id, url_iv, url_ct, username_iv, username_ct, password_iv, password_ct)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
      [
        id,
        userId,
        randomBytes(12),
        randomBytes(32),
        randomBytes(12),
        randomBytes(32),
        randomBytes(12),
        randomBytes(32),
      ],
    );
  });
  return id;
}

// ---------- vault request bodies (random bytes in the right shapes) ----------

export const b64Random = (n: number): string => randomBytes(n).toString('base64');
export const encFieldRandom = (ctBytes: number): { iv: string; ct: string } => ({
  iv: b64Random(12),
  ct: b64Random(ctBytes),
});
export const ARGON2ID_KDF = {
  algorithm: 'argon2id',
  memoryKiB: 65536,
  iterations: 3,
  parallelism: 1,
} as const;
export const PBKDF2_KDF = { algorithm: 'pbkdf2-sha256', iterations: 600000 } as const;

/** Body for POST /vault/keys. */
export function vaultKeysBody(kdf: typeof ARGON2ID_KDF | typeof PBKDF2_KDF = ARGON2ID_KDF): {
  kdf: typeof ARGON2ID_KDF | typeof PBKDF2_KDF;
  kdfSalt: string;
  wrappedDek: { iv: string; ct: string };
  recoverySalt: string;
  recoveryWrappedDek: { iv: string; ct: string };
} {
  return {
    kdf,
    kdfSalt: b64Random(16),
    wrappedDek: encFieldRandom(48),
    recoverySalt: b64Random(16),
    recoveryWrappedDek: encFieldRandom(48),
  };
}

/** A verified user with a live session; returns id + bearer header value. */
export async function signedInUser(
  pool: Pool,
  email: string,
  now: Date,
): Promise<{ id: string; token: string; auth: string }> {
  const id = await insertUser(pool, email, { createdAt: now });
  const { token } = await insertSession(pool, id, now);
  return { id, token, auth: `Bearer ${token}` };
}

// ---------- typed response readers (supertest bodies are `any`) ----------

/** `error.code` of an API error response. */
export function errCode(res: { body: unknown }): string {
  return (res.body as { error: { code: string } }).error.code;
}

/** Parse a response body with a zod schema (fails the test on a contract mismatch). */
export function dto<T>(schema: { parse: (v: unknown) => T }, res: { body: unknown }): T {
  return schema.parse(res.body);
}
