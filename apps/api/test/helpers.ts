import { Writable } from 'node:stream';
import type { Express, Router } from 'express';
import pg from 'pg';
import { createApp } from '../src/app.js';
import { loadConfig, type Config } from '../src/config.js';
import { createPool, type Pool } from '../src/db/pool.js';
import type { Mailer, OutgoingMail } from '../src/email/mailer.js';
import type { Clock } from '../src/lib/time.js';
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
  });
  return {
    ...deps,
    app,
    logs: capture.lines,
    rawLogs: capture.raw,
    close: () => deps.pool.end(),
  };
}
