// Plan step 1.1: migration file matches Schema §3, CLI argument handling, and the migrated
// test database has RLS enabled + forced with owner-isolation policies. Needs `npm run db:up`.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  MIGRATIONS_DIR,
  MigrateUsageError,
  parseArgs,
  resolveMigrationUrl,
  runMigrations,
} from '../scripts/migrate.js';

describe('0001_init.sql', () => {
  it('is exactly the SQL in docs/05_Schema.md §3', () => {
    const doc = readFileSync(join(import.meta.dirname, '../../../docs/05_Schema.md'), 'utf8');
    const section = doc.split('## 3. Migration `0001_init.sql`')[1] ?? '';
    const fenced = /```sql\n([\s\S]*?)```/.exec(section)?.[1];
    expect(fenced).toBeDefined();
    expect(readFileSync(join(MIGRATIONS_DIR, '0001_init.sql'), 'utf8')).toBe(fenced);
  });
});

describe('parseArgs', () => {
  it('defaults: up = all pending, down/redo = last one, dev database', () => {
    expect(parseArgs(['up'])).toEqual({ direction: 'up', count: Infinity, test: false });
    expect(parseArgs(['down'])).toEqual({ direction: 'down', count: 1, test: false });
    expect(parseArgs(['redo'])).toEqual({ direction: 'redo', count: 1, test: false });
  });

  it('accepts a count, "all", and --test in any position', () => {
    expect(parseArgs(['down', '2', '--test'])).toEqual({ direction: 'down', count: 2, test: true });
    expect(parseArgs(['--test', 'down', 'all'])).toEqual({
      direction: 'down',
      count: Infinity,
      test: true,
    });
  });

  it.each([
    [[]],
    [['sideways']],
    [['up', '0']],
    [['up', '-1']],
    [['up', '1.5']],
    [['up', '1', 'x']],
  ])('rejects %j', (argv) => {
    expect(() => parseArgs(argv)).toThrow(MigrateUsageError);
  });
});

describe('resolveMigrationUrl', () => {
  const env = {
    DATABASE_MIGRATION_URL: 'postgres://owner:s3cret@localhost/securevault',
    TEST_DATABASE_MIGRATION_URL: 'postgres://owner:s3cret@localhost/securevault_test',
  };

  it('uses the owner URL for the chosen database', () => {
    expect(resolveMigrationUrl(env, false)).toBe(env.DATABASE_MIGRATION_URL);
    expect(resolveMigrationUrl(env, true)).toBe(env.TEST_DATABASE_MIGRATION_URL);
  });

  it('names the missing/invalid variable without echoing any value', () => {
    expect(() => resolveMigrationUrl({}, false)).toThrow(/DATABASE_MIGRATION_URL/);
    expect(() =>
      resolveMigrationUrl({ TEST_DATABASE_MIGRATION_URL: 'mysql://x:s3cret@h' }, true),
    ).toThrow(/^(?!.*s3cret).*TEST_DATABASE_MIGRATION_URL/);
  });
});

describe('migrated test database (Schema §3–§4)', () => {
  const url = process.env.TEST_DATABASE_MIGRATION_URL ?? '';
  const client = new pg.Client({ connectionString: url });

  beforeAll(async () => {
    // Idempotent: applies 0001 only if pending (node-pg-migrate holds an advisory lock).
    await runMigrations({ databaseUrl: url, direction: 'up' });
    await client.connect();
  });

  afterAll(async () => {
    await client.end();
  });

  it('creates every table from the schema', async () => {
    const { rows } = await client.query<{ tablename: string }>(
      "SELECT tablename FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename",
    );
    expect(rows.map((r) => r.tablename)).toEqual([
      'email_codes',
      'pgmigrations',
      'recovery_grants',
      'sessions',
      'users',
      'vault_items',
      'vault_keys',
    ]);
  });

  it('enables and forces RLS on the vault tables only', async () => {
    const { rows } = await client.query<{ relname: string; on: boolean; forced: boolean }>(
      `SELECT relname, relrowsecurity AS on, relforcerowsecurity AS forced
         FROM pg_class
        WHERE relnamespace = 'public'::regnamespace AND relkind = 'r'
        ORDER BY relname`,
    );
    const rls = rows.filter((r) => r.on || r.forced);
    expect(rls).toEqual([
      { relname: 'vault_items', on: true, forced: true },
      { relname: 'vault_keys', on: true, forced: true },
    ]);
  });

  it('scopes both policies to the app role and app_current_user_id()', async () => {
    const { rows } = await client.query<{
      tablename: string;
      policyname: string;
      roles: string[];
      cmd: string;
      qual: string;
      with_check: string;
    }>(
      `SELECT tablename, policyname, roles::text[] AS roles, cmd, qual, with_check
         FROM pg_policies WHERE schemaname = 'public' ORDER BY tablename`,
    );
    expect(rows).toEqual(
      ['vault_items', 'vault_keys'].map((t) => ({
        tablename: t,
        policyname: `${t}_owner_isolation`,
        roles: ['securevault_app'],
        cmd: 'ALL',
        qual: '(user_id = app_current_user_id())',
        with_check: '(user_id = app_current_user_id())',
      })),
    );
  });

  it('gives the app role no access to the migrations table', async () => {
    const { rows } = await client.query<{ allowed: boolean }>(
      "SELECT has_table_privilege('securevault_app', 'pgmigrations', 'SELECT') AS allowed",
    );
    expect(rows[0]?.allowed).toBe(false);
  });
});
