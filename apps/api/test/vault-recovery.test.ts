// Plan step 2.8: POST /vault/recovery/{request,verify,complete} (Schema §5.5, TRD §8.2).
import { recoveryVerifyResponseSchema, vaultKeysDtoSchema } from '@securevault/shared';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { hashToken } from '../src/lib/tokens.js';
import { createVaultKeysRouter } from '../src/modules/vault-keys/routes.js';
import {
  PBKDF2_KDF,
  b64Random,
  createTestApp,
  dto,
  encFieldRandom,
  errCode,
  resetDb,
  signedInUser,
  vaultKeysBody,
} from './helpers.js';

const NOW = new Date('2026-09-01T08:00:00.000Z');
const MINUTE = 60_000;

describe('vault recovery endpoints', () => {
  const t = createTestApp({ now: NOW, routers: (deps) => [createVaultKeysRouter(deps)] });

  const post = (path: string, auth: string, body?: unknown): request.Test => {
    const r = request(t.app).post(`/api/v1/vault/${path}`).set('Authorization', auth);
    return body === undefined ? r : r.send(body as object);
  };
  const requestCode = (auth: string): request.Test => post('recovery/request', auth);
  const verify = (auth: string, code: string): request.Test =>
    post('recovery/verify', auth, { code });
  const complete = (auth: string, grant: string) =>
    post('recovery/complete', auth, {
      grant,
      kdf: PBKDF2_KDF,
      kdfSalt: b64Random(16),
      wrappedDek: encFieldRandom(48),
    });

  function lastCodeSentTo(to: string): string {
    const code = /\b(\d{6})\b/.exec(t.mailer.to(to).at(-1)?.text ?? '')?.[1];
    if (code === undefined) throw new Error(`no code emailed to ${to}`);
    return code;
  }

  /** Signed-in user with a vault; returns the body used to create it. */
  async function userWithVault(email: string) {
    const u = await signedInUser(t.pool, email, NOW);
    const keys = vaultKeysBody();
    await request(t.app)
      .post('/api/v1/vault/keys')
      .set('Authorization', u.auth)
      .send(keys)
      .expect(201);
    return { ...u, email, keys };
  }

  async function grantFor(u: { auth: string; email: string }): Promise<string> {
    await requestCode(u.auth).expect(202);
    await new Promise((r) => setImmediate(r)); // delivery runs after the response
    const res = await verify(u.auth, lastCodeSentTo(u.email)).expect(200);
    return dto(recoveryVerifyResponseSchema, res).grant;
  }

  async function grantRow(grant: string): Promise<{ used_at: Date | null } | undefined> {
    const { rows } = await t.pool.query<{ used_at: Date | null }>(
      'SELECT used_at FROM recovery_grants WHERE token_hash = $1',
      [hashToken(grant)],
    );
    return rows[0];
  }

  beforeEach(async () => {
    await resetDb();
    t.mailer.clear();
    t.clock.set(NOW);
  });

  afterAll(async () => {
    await t.close();
  });

  describe('request', () => {
    it('emails a recover_vault code → 202 {}', async () => {
      const a = await userWithVault('a@example.com');
      const res = await requestCode(a.auth).expect(202);
      expect(res.body).toEqual({});
      await new Promise((r) => setImmediate(r));
      const mails = t.mailer.to('a@example.com');
      expect(mails).toHaveLength(1);
      expect(mails[0]?.text).toMatch(/Recovery Key/);
      const { rows } = await t.pool.query<{ purpose: string }>(
        'SELECT purpose FROM email_codes WHERE user_id = $1',
        [a.id],
      );
      expect(rows.map((r) => r.purpose)).toEqual(['recover_vault']);
    });

    it('second request within 60 s → 429 RATE_LIMITED; after 60 s → 202', async () => {
      const a = await userWithVault('a@example.com');
      await requestCode(a.auth).expect(202);
      expect(errCode(await requestCode(a.auth).expect(429))).toBe('RATE_LIMITED');
      t.clock.advance(MINUTE);
      await requestCode(a.auth).expect(202);
    });

    it('no vault → 404 VAULT_NOT_FOUND and no email', async () => {
      const a = await signedInUser(t.pool, 'a@example.com', NOW);
      expect(errCode(await requestCode(a.auth).expect(404))).toBe('VAULT_NOT_FOUND');
      await new Promise((r) => setImmediate(r));
      expect(t.mailer.outbox).toHaveLength(0);
    });
  });

  describe('verify', () => {
    it('right code → grant + the stored recovery wrapper; grant stored only as a hash', async () => {
      const a = await userWithVault('a@example.com');
      await requestCode(a.auth).expect(202);
      await new Promise((r) => setImmediate(r));
      const res = await verify(a.auth, lastCodeSentTo(a.email)).expect(200);
      const body = dto(recoveryVerifyResponseSchema, res);
      expect(body.recoverySalt).toBe(a.keys.recoverySalt);
      expect(body.recoveryWrappedDek).toEqual(a.keys.recoveryWrappedDek);
      expect(await grantRow(body.grant)).toEqual({ used_at: null });
      const { rows } = await t.pool.query('SELECT * FROM recovery_grants');
      expect(JSON.stringify(rows)).not.toContain(body.grant);
    });

    it('wrong code → CODE_INVALID with attemptsLeft; no request → CODE_EXPIRED', async () => {
      const a = await userWithVault('a@example.com');
      expect(errCode(await verify(a.auth, '000000').expect(400))).toBe('CODE_EXPIRED');
      await requestCode(a.auth).expect(202);
      await new Promise((r) => setImmediate(r));
      const right = lastCodeSentTo(a.email);
      const wrong = right === '111111' ? '222222' : '111111';
      const res = await verify(a.auth, wrong).expect(400);
      expect(res.body).toMatchObject({
        error: { code: 'CODE_INVALID', details: { attemptsLeft: 4 } },
      });
      const { rows } = await t.pool.query('SELECT 1 FROM recovery_grants');
      expect(rows).toHaveLength(0);
    });

    it('a code is single use; expired code (+11 min) → CODE_EXPIRED', async () => {
      const a = await userWithVault('a@example.com');
      await requestCode(a.auth).expect(202);
      await new Promise((r) => setImmediate(r));
      const code = lastCodeSentTo(a.email);
      await verify(a.auth, code).expect(200);
      expect(errCode(await verify(a.auth, code).expect(400))).toBe('CODE_EXPIRED');
      t.clock.advance(MINUTE);
      await requestCode(a.auth).expect(202);
      await new Promise((r) => setImmediate(r));
      t.clock.advance(11 * MINUTE);
      expect(errCode(await verify(a.auth, lastCodeSentTo(a.email)).expect(400))).toBe(
        'CODE_EXPIRED',
      );
    });

    it('a code issued to A cannot be used by B', async () => {
      const a = await userWithVault('a@example.com');
      const b = await userWithVault('b@example.com');
      await requestCode(a.auth).expect(202);
      await new Promise((r) => setImmediate(r));
      expect(errCode(await verify(b.auth, lastCodeSentTo(a.email)).expect(400))).toBe(
        'CODE_EXPIRED',
      );
    });

    it('verify for password reset codes does not work here (purpose bound)', async () => {
      const a = await userWithVault('a@example.com');
      // A verify_email/reset code in the table must not satisfy recover_vault.
      await t.pool.query(
        `INSERT INTO email_codes (user_id, purpose, code_hmac, expires_at, created_at)
         VALUES ($1, 'reset_password', $2, $3, $4)`,
        [a.id, 'f'.repeat(64), new Date(NOW.getTime() + 10 * MINUTE), NOW],
      );
      expect(errCode(await verify(a.auth, '123456').expect(400))).toBe('CODE_EXPIRED');
    });
  });

  describe('complete', () => {
    it('valid grant → 200 VaultKeysDTO (keyVersion + 1, new wrapper) and grant marked used', async () => {
      const a = await userWithVault('a@example.com');
      const grant = await grantFor(a);
      const body = {
        grant,
        kdf: PBKDF2_KDF,
        kdfSalt: b64Random(16),
        wrappedDek: encFieldRandom(48),
      };
      const res = await post('recovery/complete', a.auth, body).expect(200);
      expect(dto(vaultKeysDtoSchema, res)).toMatchObject({
        kdf: PBKDF2_KDF,
        kdfSalt: body.kdfSalt,
        wrappedDek: body.wrappedDek,
        keyVersion: 2,
      });
      expect((await grantRow(grant))?.used_at).toEqual(NOW);
    });

    it('reused grant → 410 RECOVERY_GRANT_EXPIRED', async () => {
      const a = await userWithVault('a@example.com');
      const grant = await grantFor(a);
      await complete(a.auth, grant).expect(200);
      const res = await complete(a.auth, grant).expect(410);
      expect(res.body).toEqual({
        error: {
          code: 'RECOVERY_GRANT_EXPIRED',
          message: 'This recovery session expired. Start again.',
        },
      });
    });

    it('expired grant (10 min) → 410; one second before expiry still works', async () => {
      const a = await userWithVault('a@example.com');
      const g1 = await grantFor(a);
      t.clock.advance(10 * MINUTE);
      expect(errCode(await complete(a.auth, g1).expect(410))).toBe('RECOVERY_GRANT_EXPIRED');
      t.clock.advance(MINUTE);
      const g2 = await grantFor(a);
      t.clock.advance(10 * MINUTE - 1000);
      await complete(a.auth, g2).expect(200);
    });

    it("another user's grant is rejected and changes nothing", async () => {
      const a = await userWithVault('a@example.com');
      const b = await userWithVault('b@example.com');
      const aGrant = await grantFor(a);
      const bBefore = await request(t.app).get('/api/v1/vault/keys').set('Authorization', b.auth);
      expect(errCode(await complete(b.auth, aGrant).expect(410))).toBe('RECOVERY_GRANT_EXPIRED');
      const bAfter = await request(t.app).get('/api/v1/vault/keys').set('Authorization', b.auth);
      expect(bAfter.body).toEqual(bBefore.body);
      // A's grant is still unused and works for A.
      expect((await grantRow(aGrant))?.used_at).toBeNull();
      await complete(a.auth, aGrant).expect(200);
    });

    it('unknown grant → 410; malformed grant or downgraded KDF → 400', async () => {
      const a = await userWithVault('a@example.com');
      await complete(a.auth, 'A'.repeat(43)).expect(410);
      await complete(a.auth, 'short').expect(400);
      const grant = await grantFor(a);
      await post('recovery/complete', a.auth, {
        grant,
        kdf: { algorithm: 'pbkdf2-sha256', iterations: 1000 },
        kdfSalt: b64Random(16),
        wrappedDek: encFieldRandom(48),
      }).expect(400);
      expect((await grantRow(grant))?.used_at).toBeNull();
    });

    it('concurrent completes with one grant → exactly one 200', async () => {
      const a = await userWithVault('a@example.com');
      const grant = await grantFor(a);
      const results = await Promise.all([complete(a.auth, grant), complete(a.auth, grant)]);
      expect(results.map((r) => r.status).sort()).toEqual([200, 410]);
    });
  });

  it('every route requires auth', async () => {
    for (const path of ['request', 'verify', 'complete']) {
      await request(t.app).post(`/api/v1/vault/recovery/${path}`).send({}).expect(401);
    }
  });

  it('logs never contain codes or grants', async () => {
    const a = await userWithVault('a@example.com');
    const grant = await grantFor(a);
    const raw = t.rawLogs();
    expect(raw).not.toContain(grant);
    expect(raw).not.toContain(lastCodeSentTo(a.email));
  });
});
