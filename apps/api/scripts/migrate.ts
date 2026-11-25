/**
 * Programmatic migration runner (Schema §3, plan step 1.1).
 *
 *   tsx scripts/migrate.ts <up|down|redo> [count|all] [--test]
 *
 * Uses DATABASE_MIGRATION_URL (or TEST_DATABASE_MIGRATION_URL with --test): the **owner** role.
 * The app role (DATABASE_URL) can't create objects and must never run migrations.
 * Defaults: `up` applies all pending, `down` and `redo` act on the last 1 migration.
 */
import { join } from 'node:path';
import { runner } from 'node-pg-migrate';

export type Direction = 'up' | 'down' | 'redo';

export interface MigrateArgs {
  direction: Direction;
  /** Number of migrations; `Infinity` = all. */
  count: number;
  test: boolean;
}

export const MIGRATIONS_DIR = join(import.meta.dirname, '..', 'migrations');
export const MIGRATIONS_TABLE = 'pgmigrations';

const USAGE = 'Usage: migrate <up|down|redo> [count|all] [--test]';

export class MigrateUsageError extends Error {
  override readonly name = 'MigrateUsageError';
}

export function parseArgs(argv: readonly string[]): MigrateArgs {
  const test = argv.includes('--test');
  const rest = argv.filter((a) => a !== '--test');
  const [direction, countArg, ...extra] = rest;
  if (direction !== 'up' && direction !== 'down' && direction !== 'redo') {
    throw new MigrateUsageError(USAGE);
  }
  if (extra.length > 0) throw new MigrateUsageError(USAGE);

  let count: number;
  if (countArg === undefined) {
    count = direction === 'up' ? Infinity : 1;
  } else if (countArg === 'all') {
    count = Infinity;
  } else if (/^[1-9]\d*$/.test(countArg)) {
    count = Number(countArg);
  } else {
    throw new MigrateUsageError(`Invalid count "${countArg}". ${USAGE}`);
  }
  return { direction, count, test };
}

/** Pick the owner-role URL for the target database; the error names the variable, never a value. */
export function resolveMigrationUrl(
  env: Record<string, string | undefined>,
  test: boolean,
): string {
  const name = test ? 'TEST_DATABASE_MIGRATION_URL' : 'DATABASE_MIGRATION_URL';
  const url = env[name]?.trim();
  if (url === undefined || url === '' || !/^postgres(ql)?:\/\/\S+$/.test(url)) {
    throw new MigrateUsageError(`${name} must be set to a postgres:// connection URL`);
  }
  return url;
}

export interface RunMigrationsOptions {
  databaseUrl: string;
  direction: 'up' | 'down';
  count?: number;
  /** Receives progress lines; defaults to silent. */
  log?: (msg: string) => void;
}

/** Apply or roll back migrations; returns the names of the migrations that ran. */
export async function runMigrations(opts: RunMigrationsOptions): Promise<string[]> {
  const log = opts.log ?? ((): void => undefined);
  const ran = await runner({
    databaseUrl: opts.databaseUrl,
    dir: MIGRATIONS_DIR,
    migrationsTable: MIGRATIONS_TABLE,
    direction: opts.direction,
    count: opts.count ?? (opts.direction === 'up' ? Infinity : 1),
    checkOrder: true,
    singleTransaction: true,
    // Log only node-pg-migrate's progress messages; they never include the connection URL.
    log,
    verbose: false,
  });
  return ran.map((m) => m.name);
}

export async function main(
  argv: readonly string[],
  env: Record<string, string | undefined>,
): Promise<void> {
  const args = parseArgs(argv);
  const databaseUrl = resolveMigrationUrl(env, args.test);
  const target = args.test ? 'test database' : 'database';
  const log = (msg: string): void => {
    console.log(msg);
  };

  const steps: ('up' | 'down')[] = args.direction === 'redo' ? ['down', 'up'] : [args.direction];
  for (const direction of steps) {
    const ran = await runMigrations({ databaseUrl, direction, count: args.count, log });
    console.log(
      ran.length === 0
        ? `No migrations to run ${direction} on the ${target}.`
        : `Migrated ${direction} on the ${target}: ${ran.join(', ')}`,
    );
  }
}

if (import.meta.main) {
  main(process.argv.slice(2), process.env).catch((err: unknown) => {
    console.error(
      err instanceof MigrateUsageError ? err.message : `Migration failed: ${String(err)}`,
    );
    process.exitCode = 1;
  });
}
