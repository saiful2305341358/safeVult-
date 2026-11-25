/**
 * Environment configuration (TRD §4.1). Parsed once at startup with zod; the server refuses to
 * start on any invalid value. Error messages name the variable, never its value (secrets).
 */
import { z } from 'zod';

/** `KEY=` in a .env file arrives as '' — treat that as "not set". */
const optionalString = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  z.string().optional(),
);

const postgresUrl = z
  .string()
  .regex(/^postgres(ql)?:\/\/\S+$/, 'must be a postgres:// connection URL');

const optionalPostgresUrl = z.preprocess(
  (v) => (typeof v === 'string' && v.trim() === '' ? undefined : v),
  postgresUrl.optional(),
);

const booleanFlag = z
  .enum(['true', 'false'], { error: "must be 'true' or 'false'" })
  .transform((v) => v === 'true');

const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65_535).default(8080),
    DATABASE_URL: postgresUrl,
    DATABASE_MIGRATION_URL: optionalPostgresUrl,
    TEST_DATABASE_URL: optionalPostgresUrl,
    TEST_DATABASE_MIGRATION_URL: optionalPostgresUrl,
    SMTP_HOST: z.string().min(1).default('localhost'),
    SMTP_PORT: z.coerce.number().int().min(1).max(65_535).default(1025),
    SMTP_USER: optionalString,
    SMTP_PASS: optionalString,
    SMTP_FROM: z.string().min(3).default('SecureVault <no-reply@securevault.local>'),
    // SECURITY: TRD §8.4 — HMAC key for email codes, at least 32 bytes of hex. Whole bytes only:
    // an odd trailing hex digit would be silently dropped when decoding the key.
    CODE_PEPPER: z
      .string()
      .regex(/^(?:[0-9a-fA-F]{2}){32,}$/, 'must be at least 64 hex characters (whole bytes)'),
    CORS_ALLOWED_ORIGINS: z
      .string()
      .default('')
      .transform((v) =>
        v
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s !== ''),
      ),
    TRUST_PROXY: booleanFlag.default(false),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
  })
  .superRefine((env, ctx) => {
    // SECURITY: TRD §12.12 — production must sit behind a TLS-terminating reverse proxy.
    if (env.NODE_ENV === 'production' && !env.TRUST_PROXY) {
      ctx.addIssue({
        code: 'custom',
        path: ['TRUST_PROXY'],
        message: "must be 'true' in production (the API is only served over HTTPS via a proxy)",
      });
    }
  });

export type Config = z.infer<typeof envSchema>;

export class ConfigError extends Error {
  override readonly name = 'ConfigError';
  readonly issues: readonly string[];

  constructor(issues: readonly string[]) {
    super(`Invalid environment configuration:\n${issues.map((i) => `  - ${i}`).join('\n')}`);
    this.issues = issues;
  }
}

/** Parse and validate environment variables. Throws `ConfigError` listing every problem. */
export function loadConfig(env: Record<string, string | undefined>): Config {
  const result = envSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(
      result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`),
    );
  }
  return result.data;
}
