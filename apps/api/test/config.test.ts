import { describe, expect, it } from 'vitest';
import { ConfigError, loadConfig } from '../src/config.js';

const PEPPER = '0123456789abcdef'.repeat(4);
const base = {
  DATABASE_URL: 'postgres://securevault_app:devpass@localhost:5432/securevault',
  CODE_PEPPER: PEPPER,
};

function configError(env: Record<string, string | undefined>): ConfigError {
  try {
    loadConfig(env);
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError);
    return err as ConfigError;
  }
  throw new Error('expected loadConfig to throw ConfigError');
}

describe('loadConfig (TRD §4.1)', () => {
  it('applies the documented defaults', () => {
    const config = loadConfig(base);
    expect(config).toMatchObject({
      NODE_ENV: 'development',
      PORT: 8080,
      SMTP_HOST: 'localhost',
      SMTP_PORT: 1025,
      SMTP_FROM: 'SecureVault <no-reply@securevault.local>',
      CORS_ALLOWED_ORIGINS: [],
      TRUST_PROXY: false,
      LOG_LEVEL: 'info',
    });
    expect(config.SMTP_USER).toBeUndefined();
  });

  it('parses the values from .env.example shape (empty strings mean unset)', () => {
    const config = loadConfig({
      ...base,
      NODE_ENV: 'test',
      PORT: '9090',
      SMTP_USER: '',
      SMTP_PASS: '   ',
      DATABASE_MIGRATION_URL: '',
      CORS_ALLOWED_ORIGINS: ' chrome-extension://abc , https://x.example ,, ',
      TRUST_PROXY: 'true',
      LOG_LEVEL: 'silent',
    });
    expect(config.PORT).toBe(9090);
    expect(config.SMTP_USER).toBeUndefined();
    expect(config.SMTP_PASS).toBeUndefined();
    expect(config.DATABASE_MIGRATION_URL).toBeUndefined();
    expect(config.CORS_ALLOWED_ORIGINS).toEqual(['chrome-extension://abc', 'https://x.example']);
    expect(config.TRUST_PROXY).toBe(true);
  });

  it('reports every invalid variable at once', () => {
    const err = configError({
      DATABASE_URL: 'mysql://nope',
      CODE_PEPPER: 'too-short',
      PORT: '70000',
      TRUST_PROXY: 'yes',
      NODE_ENV: 'staging',
    });
    const keys = err.issues.map((i) => i.split(':')[0]);
    expect(keys).toEqual(
      expect.arrayContaining(['DATABASE_URL', 'CODE_PEPPER', 'PORT', 'TRUST_PROXY', 'NODE_ENV']),
    );
  });

  it('requires DATABASE_URL and CODE_PEPPER', () => {
    const err = configError({});
    expect(err.message).toContain('DATABASE_URL');
    expect(err.message).toContain('CODE_PEPPER');
  });

  it('never echoes secret values in the error message', () => {
    const secretPepper = 'not-hex-but-very-secret-value';
    const secretUrl = 'mysql://admin:topsecretpw@db';
    const err = configError({ DATABASE_URL: secretUrl, CODE_PEPPER: secretPepper });
    expect(err.message).not.toContain('topsecretpw');
    expect(err.message).not.toContain(secretPepper);
  });

  it('refuses production without TRUST_PROXY=true (HTTPS via proxy only)', () => {
    const err = configError({ ...base, NODE_ENV: 'production' });
    expect(err.message).toContain('TRUST_PROXY');
    expect(loadConfig({ ...base, NODE_ENV: 'production', TRUST_PROXY: 'true' }).TRUST_PROXY).toBe(
      true,
    );
  });

  it('accepts a 64-hex-char pepper and rejects 63', () => {
    expect(loadConfig(base).CODE_PEPPER).toBe(PEPPER);
    expect(() => loadConfig({ ...base, CODE_PEPPER: PEPPER.slice(1) })).toThrow(ConfigError);
  });

  it('accepts longer whole-byte peppers but rejects an odd number of hex digits', () => {
    expect(loadConfig({ ...base, CODE_PEPPER: `${PEPPER}ab` }).CODE_PEPPER).toBe(`${PEPPER}ab`);
    expect(() => loadConfig({ ...base, CODE_PEPPER: `${PEPPER}a` })).toThrow(ConfigError);
  });
});
