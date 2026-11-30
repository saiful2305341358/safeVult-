/**
 * API entry point: load config (fail fast), build the app, listen, shut down cleanly.
 * Run with `npm run dev:api` (tsx watch + .env) or `npm -w @securevault/api start`.
 */
import { ConfigError, loadConfig, type Config } from './config.js';
import { createApp } from './app.js';
import { createPool } from './db/pool.js';
import type { ServiceDeps } from './deps.js';
import { createMailer } from './email/mailer.js';
import { startCleanupJob } from './jobs/cleanup.js';
import { systemClock } from './lib/time.js';
import { createLogger } from './logger.js';
import { createAccountRouter } from './modules/account/routes.js';
import { createAuthRouter } from './modules/auth/routes.js';
import { createVaultItemsRouter } from './modules/vault-items/routes.js';
import { createVaultKeysRouter } from './modules/vault-keys/routes.js';

function readConfig(): Config {
  try {
    return loadConfig(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      // Names of invalid variables only — values may be secrets (TRD §4.1).
      console.error(err.message);
      process.exit(1);
    }
    throw err;
  }
}

const config = readConfig();
const logger = createLogger(config);
// App role only (RLS enforced).
const pool = createPool({ connectionString: config.DATABASE_URL, logger });
const deps: ServiceDeps = {
  config,
  logger,
  pool,
  clock: systemClock,
  mailer: createMailer(config),
};
const app = createApp({
  config,
  logger,
  routers: [
    createAuthRouter(deps),
    createAccountRouter(deps),
    createVaultKeysRouter(deps),
    createVaultItemsRouter(deps),
  ],
});

const server = app.listen(config.PORT, (err?: Error) => {
  if (err) {
    logger.fatal({ err }, 'failed to start');
    process.exit(1);
  }
  logger.info({ port: config.PORT }, 'SecureVault API listening');
});

// Schema §6: housekeeping at startup and every 60 minutes.
const cleanupJob = startCleanupJob(deps);

function shutdown(signal: NodeJS.Signals): void {
  logger.info({ signal }, 'shutting down');
  server.close(() => {
    cleanupJob
      .stop()
      .then(() => pool.end())
      .then(
        () => process.exit(0),
        () => process.exit(1),
      );
  });
  // Don't hang forever on keep-alive connections.
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
