# 05 — Database Schema, Row-Level Security & Auth Flow

PostgreSQL **18.7**. Migrations: node-pg-migrate 9.0.0 with **SQL files** in `apps/api/migrations/` (`-- Up Migration` / `-- Down Migration` markers). The SQL below is the exact content of `0001_init.sql`; later changes go in new numbered files — never edit an applied migration.

The server is a **zero-knowledge ciphertext store**: it stores account data, wrapped keys, and AES-GCM ciphertext. It can never decrypt vault fields. Cookie data and visit history are **not** in this database (they live only in the extension's `chrome.storage.local`, see `04_TRD.md` §5.3).

---

## 1. Entity-relationship overview

```mermaid
erDiagram
    users ||--o{ email_codes : "has"
    users ||--o{ sessions : "has"
    users ||--o{ recovery_grants : "has"
    users ||--o| vault_keys : "owns (0..1)"
    users ||--o{ vault_items : "owns"

    users {
      uuid id PK
      text email UK
      text password_hash
      timestamptz email_verified_at
      int failed_login_count
      timestamptz locked_until
    }
    email_codes {
      uuid id PK
      uuid user_id FK
      text purpose
      text code_hmac
      int attempts
      timestamptz expires_at
      timestamptz consumed_at
    }
    sessions {
      uuid id PK
      uuid user_id FK
      bytea token_hash UK
      timestamptz expires_at
      timestamptz revoked_at
    }
    recovery_grants {
      uuid id PK
      uuid user_id FK
      bytea token_hash UK
      timestamptz expires_at
      timestamptz used_at
    }
    vault_keys {
      uuid user_id PK,FK
      text kdf_algorithm
      jsonb kdf_params
      bytea kdf_salt
      bytea wrapped_dek_iv
      bytea wrapped_dek_ct
      bytea recovery_salt
      bytea recovery_wrapped_dek_iv
      bytea recovery_wrapped_dek_ct
      int key_version
    }
    vault_items {
      uuid id PK
      uuid user_id FK
      bytea url_iv
      bytea url_ct
      bytea username_iv
      bytea username_ct
      bytea password_iv
      bytea password_ct
      int version
    }
```

Table groups:
- **Auth tables** (`users`, `email_codes`, `sessions`, `recovery_grants`): accessed only by `modules/auth`, `modules/account`, and the `requireAuth` middleware. No RLS (lookups happen before a user is known), protected by code ownership + tests.
- **Vault tables** (`vault_keys`, `vault_items`): **RLS enabled and forced**; every query runs inside `withUserTx(userId)`.

---

## 2. Database roles (cluster level)

`docker/postgres/init.sql` (runs once when the container volume is created):

```sql
-- Owner: runs migrations, owns all objects. Never used by the running API.
CREATE ROLE securevault_owner LOGIN PASSWORD 'devpass';
-- App: used by the API at runtime. Cannot bypass RLS, cannot create objects.
CREATE ROLE securevault_app LOGIN PASSWORD 'devpass'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION;

CREATE DATABASE securevault      OWNER securevault_owner;
CREATE DATABASE securevault_test OWNER securevault_owner;
```
Production passwords come from secrets, never `devpass`.

---

## 3. Migration `0001_init.sql`

```sql
-- Up Migration

-- ---------- helpers ----------
CREATE FUNCTION set_updated_at() RETURNS trigger
LANGUAGE plpgsql AS $$
BEGIN
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

-- Returns the user id set by the API for the current transaction, or NULL.
CREATE FUNCTION app_current_user_id() RETURNS uuid
LANGUAGE sql STABLE AS $$
  SELECT nullif(current_setting('app.user_id', true), '')::uuid
$$;

-- ---------- users ----------
CREATE TABLE users (
  id                  uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  email               text        NOT NULL,
  password_hash       text        NOT NULL,                       -- bcrypt, cost 12
  email_verified_at   timestamptz,
  failed_login_count  integer     NOT NULL DEFAULT 0,
  locked_until        timestamptz,
  created_at          timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT users_email_key        UNIQUE (email),
  CONSTRAINT users_email_normalized CHECK (email = lower(btrim(email)) AND length(email) BETWEEN 3 AND 254),
  CONSTRAINT users_password_hash_fmt CHECK (password_hash ~ '^\$2[aby]\$12\$.{53}$'),
  CONSTRAINT users_failed_login_nonneg CHECK (failed_login_count >= 0)
);
CREATE TRIGGER users_set_updated_at BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- email_codes ----------
CREATE TABLE email_codes (
  id           uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose      text        NOT NULL,
  code_hmac    text        NOT NULL,                              -- hex HMAC-SHA256(pepper, purpose:userId:code)
  attempts     integer     NOT NULL DEFAULT 0,
  expires_at   timestamptz NOT NULL,
  consumed_at  timestamptz,
  created_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT email_codes_purpose  CHECK (purpose IN ('verify_email', 'reset_password', 'recover_vault')),
  CONSTRAINT email_codes_hmac_fmt CHECK (code_hmac ~ '^[0-9a-f]{64}$'),
  CONSTRAINT email_codes_attempts CHECK (attempts BETWEEN 0 AND 5)
);
CREATE INDEX email_codes_active_idx
  ON email_codes (user_id, purpose, created_at DESC)
  WHERE consumed_at IS NULL;
CREATE INDEX email_codes_expires_idx ON email_codes (expires_at);

-- ---------- sessions ----------
CREATE TABLE sessions (
  id            uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id       uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash    bytea       NOT NULL,                             -- SHA-256(token)
  user_agent    text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  last_used_at  timestamptz NOT NULL DEFAULT now(),
  expires_at    timestamptz NOT NULL,
  revoked_at    timestamptz,
  CONSTRAINT sessions_token_hash_key UNIQUE (token_hash),
  CONSTRAINT sessions_token_hash_len CHECK (octet_length(token_hash) = 32),
  CONSTRAINT sessions_user_agent_len CHECK (user_agent IS NULL OR length(user_agent) <= 512),
  CONSTRAINT sessions_expiry_after_create CHECK (expires_at > created_at)
);
CREATE INDEX sessions_user_active_idx ON sessions (user_id) WHERE revoked_at IS NULL;
CREATE INDEX sessions_expires_idx ON sessions (expires_at);

-- ---------- recovery_grants ----------
CREATE TABLE recovery_grants (
  id          uuid        PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id     uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  bytea       NOT NULL,                               -- SHA-256(grant)
  expires_at  timestamptz NOT NULL,
  used_at     timestamptz,
  created_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT recovery_grants_token_hash_key UNIQUE (token_hash),
  CONSTRAINT recovery_grants_token_hash_len CHECK (octet_length(token_hash) = 32)
);
CREATE INDEX recovery_grants_user_idx ON recovery_grants (user_id);

-- ---------- vault_keys (1 row per user with a vault) ----------
CREATE TABLE vault_keys (
  user_id                  uuid        PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  kdf_algorithm            text        NOT NULL,
  kdf_params               jsonb       NOT NULL,
  kdf_salt                 bytea       NOT NULL,
  wrapped_dek_iv           bytea       NOT NULL,
  wrapped_dek_ct           bytea       NOT NULL,
  recovery_salt            bytea       NOT NULL,
  recovery_wrapped_dek_iv  bytea       NOT NULL,
  recovery_wrapped_dek_ct  bytea       NOT NULL,
  key_version              integer     NOT NULL DEFAULT 1,
  recovery_created_at      timestamptz NOT NULL DEFAULT now(),
  created_at               timestamptz NOT NULL DEFAULT now(),
  updated_at               timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vault_keys_kdf CHECK (
       (kdf_algorithm = 'argon2id'
        AND kdf_params = '{"memoryKiB": 65536, "iterations": 3, "parallelism": 1}'::jsonb)
    OR (kdf_algorithm = 'pbkdf2-sha256'
        AND kdf_params = '{"iterations": 600000}'::jsonb)
  ),
  CONSTRAINT vault_keys_kdf_salt_len   CHECK (octet_length(kdf_salt) = 16),
  CONSTRAINT vault_keys_wrap_iv_len    CHECK (octet_length(wrapped_dek_iv) = 12),
  CONSTRAINT vault_keys_wrap_ct_len    CHECK (octet_length(wrapped_dek_ct) = 48),   -- 32-byte DEK + 16-byte tag
  CONSTRAINT vault_keys_rec_salt_len   CHECK (octet_length(recovery_salt) = 16),
  CONSTRAINT vault_keys_rec_iv_len     CHECK (octet_length(recovery_wrapped_dek_iv) = 12),
  CONSTRAINT vault_keys_rec_ct_len     CHECK (octet_length(recovery_wrapped_dek_ct) = 48),
  CONSTRAINT vault_keys_version_pos    CHECK (key_version >= 1)
);
CREATE TRIGGER vault_keys_set_updated_at BEFORE UPDATE ON vault_keys
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- vault_items ----------
CREATE TABLE vault_items (
  id           uuid        PRIMARY KEY,                           -- generated by the client (AAD binding)
  user_id      uuid        NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  url_iv       bytea       NOT NULL,
  url_ct       bytea       NOT NULL,
  username_iv  bytea       NOT NULL,
  username_ct  bytea       NOT NULL,
  password_iv  bytea       NOT NULL,
  password_ct  bytea       NOT NULL,
  version      integer     NOT NULL DEFAULT 1,
  created_at   timestamptz NOT NULL DEFAULT now(),
  updated_at   timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT vault_items_url_iv_len      CHECK (octet_length(url_iv) = 12),
  CONSTRAINT vault_items_username_iv_len CHECK (octet_length(username_iv) = 12),
  CONSTRAINT vault_items_password_iv_len CHECK (octet_length(password_iv) = 12),
  CONSTRAINT vault_items_url_ct_len      CHECK (octet_length(url_ct)      BETWEEN 16 AND 8208), -- ≤2048 chars UTF-8 + tag
  CONSTRAINT vault_items_username_ct_len CHECK (octet_length(username_ct) BETWEEN 16 AND 1040), -- ≤256 chars UTF-8 + tag
  CONSTRAINT vault_items_password_ct_len CHECK (octet_length(password_ct) BETWEEN 16 AND 1040),
  CONSTRAINT vault_items_version_pos     CHECK (version >= 1)
);
CREATE INDEX vault_items_user_updated_idx ON vault_items (user_id, updated_at DESC);
CREATE TRIGGER vault_items_set_updated_at BEFORE UPDATE ON vault_items
  FOR EACH ROW EXECUTE FUNCTION set_updated_at();

-- ---------- Row-Level Security (vault tables) ----------
ALTER TABLE vault_keys  ENABLE ROW LEVEL SECURITY;
ALTER TABLE vault_keys  FORCE  ROW LEVEL SECURITY;
ALTER TABLE vault_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE vault_items FORCE  ROW LEVEL SECURITY;

CREATE POLICY vault_keys_owner_isolation ON vault_keys
  FOR ALL TO securevault_app
  USING      (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());

CREATE POLICY vault_items_owner_isolation ON vault_items
  FOR ALL TO securevault_app
  USING      (user_id = app_current_user_id())
  WITH CHECK (user_id = app_current_user_id());

-- ---------- privileges ----------
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO securevault_app;
GRANT SELECT, INSERT, UPDATE, DELETE
  ON users, email_codes, sessions, recovery_grants, vault_keys, vault_items
  TO securevault_app;
GRANT EXECUTE ON FUNCTION app_current_user_id() TO securevault_app;
-- securevault_app gets NO access to the pgmigrations table.

-- Down Migration
DROP TABLE IF EXISTS vault_items;
DROP TABLE IF EXISTS vault_keys;
DROP TABLE IF EXISTS recovery_grants;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS email_codes;
DROP TABLE IF EXISTS users;
DROP FUNCTION IF EXISTS app_current_user_id();
DROP FUNCTION IF EXISTS set_updated_at();
```

### 3.1 Column ↔ DTO mapping
| DB | API DTO (`04_TRD.md` §8.1) |
|---|---|
| `vault_items.url_iv` / `url_ct` | `url: { iv, ct }` (Base64) |
| `username_iv` / `username_ct` | `username: { iv, ct }` |
| `password_iv` / `password_ct` | `password: { iv, ct }` |
| `version`, `created_at`, `updated_at` | `version`, `createdAt`, `updatedAt` |
| `vault_keys.kdf_algorithm` + `kdf_params` | `kdf: { algorithm, ...params }` |
| `kdf_salt` | `kdfSalt` |
| `wrapped_dek_iv` / `wrapped_dek_ct` | `wrappedDek: { iv, ct }` |
| `recovery_salt`, `recovery_wrapped_dek_*` | returned **only** by `POST /vault/recovery/verify` |

`pg` returns `bytea` as Node `Buffer`; convert with `buf.toString('base64')` / `Buffer.from(b64, 'base64')`.

---

## 4. Row-Level Security usage (API)

### 4.1 Transaction helper (`apps/api/src/db/tx.ts`)
```ts
export async function withUserTx<T>(
  pool: Pool,
  userId: string,
  fn: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // SECURITY (TRD §12.9): scope every vault query to this user via RLS.
    await client.query("SELECT set_config('app.user_id', $1, true)", [userId]); // true = LOCAL to this tx
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
```
- `set_config(..., true)` is transaction-local, so pooled connections never leak a user id between requests.
- Outside a `withUserTx`, `app_current_user_id()` is `NULL` → vault queries return **zero rows** and inserts fail the `WITH CHECK` (fail closed).
- Repos still include `WHERE user_id = $n` in queries (defense in depth + index use).
- Foreign-key `ON DELETE CASCADE` from `users` removes vault rows (referential actions are not filtered by RLS).

### 4.2 Required RLS tests (`apps/api/test/rls.test.ts`)
1. As `securevault_app` with `app.user_id = A`: `SELECT * FROM vault_items` returns only A's rows even without a `WHERE`.
2. With `app.user_id = A`: `UPDATE vault_items SET version = version WHERE id = <B's item>` affects 0 rows; `DELETE` likewise.
3. With `app.user_id = A`: `INSERT INTO vault_items (..., user_id) VALUES (..., B)` → error (WITH CHECK).
4. With no `app.user_id`: `SELECT count(*) FROM vault_items` = 0.
5. Deleting user A cascades A's `vault_keys`/`vault_items`, leaves B's.

---

## 5. Auth flows (server view)

### 5.1 Register → verify
```
POST /auth/register {email, password}
  normalize email (trim + lower); validate (TRD §8.2)
  if user exists:
     if verified → do nothing visible (optionally email "someone tried to register")   → 202 {}
     if unverified → update password_hash, issue new verify_email code              → 202 {}
  else INSERT users(email, password_hash=bcrypt(password,12)); issue verify_email code → 202 {}

issueCode(user, purpose):
  UPDATE email_codes SET consumed_at=now() WHERE user_id=$1 AND purpose=$2 AND consumed_at IS NULL
  code = randomInt(0..999999) zero-padded
  INSERT email_codes(user_id, purpose, code_hmac=HMAC(pepper, purpose:userId:code), expires_at=now()+10min)
  send email (template per purpose)
  (cooldown: reject if a code for (user,purpose) was created < 60 s ago → RATE_LIMITED)

POST /auth/verify-email {email, code}
  user = by email; active = latest unconsumed verify_email code
  missing/expired → CODE_EXPIRED; attempts ≥ 5 → CODE_ATTEMPTS_EXCEEDED
  constant-time compare HMAC; mismatch → attempts+1 → CODE_INVALID (details.attemptsLeft)
  match → consumed_at=now(); users.email_verified_at=now(); createSession → 200 {token, expiresAt, user}
```

### 5.2 Login & sessions
```
POST /auth/login {email, password}
  user = by email (or dummy)
  if user.locked_until > now() → ACCOUNT_LOCKED (423)
  ok = bcrypt.compare(password, user?.password_hash ?? DUMMY_HASH)
  !ok → failed_login_count+1 (if user); if count ≥ 10 → locked_until = now()+15min, count=0 → INVALID_CREDENTIALS
  ok & !verified → issue verify_email code → EMAIL_NOT_VERIFIED (403)
  ok → failed_login_count=0, locked_until=NULL; createSession

createSession(user, userAgent):
  token = base64url(randomBytes(32)); INSERT sessions(user_id, token_hash=sha256(token), user_agent, expires_at=now()+30 days)
  return token (only time it exists in plaintext server-side)

requireAuth middleware:
  parse "Authorization: Bearer <token>" (43 chars base64url) else 401
  SELECT s.id, s.user_id, s.last_used_at FROM sessions s JOIN users u ON u.id = s.user_id
   WHERE s.token_hash = $1 AND s.revoked_at IS NULL AND s.expires_at > now() AND u.email_verified_at IS NOT NULL
  none → 401 UNAUTHORIZED
  if last_used_at < now()-10min → UPDATE last_used_at=now()
  req.auth = { userId, sessionId }

POST /auth/logout → UPDATE sessions SET revoked_at=now() WHERE id=$sessionId
```

### 5.3 Account password reset
```
POST /auth/password-reset/request {email} → if verified user exists: issueCode(reset_password) → always 202
POST /auth/password-reset/confirm {email, code, newPassword}
  verify code (as 5.1) → UPDATE users SET password_hash=bcrypt(newPassword), failed_login_count=0, locked_until=NULL
  UPDATE sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL → 204
```
Vault data is untouched (it is encrypted with the Master Password-derived key, not the account password).

### 5.4 Vault setup / change Master Password (all inside `withUserTx`)
```
POST /vault/keys      → INSERT vault_keys(...)              (unique PK → VAULT_EXISTS on conflict)
PUT  /vault/keys/master {kdf, kdfSalt, wrappedDek, keyVersion}
     UPDATE vault_keys SET kdf_*, wrapped_dek_*, key_version = key_version + 1
      WHERE user_id = $uid AND key_version = $keyVersion     (0 rows → VERSION_CONFLICT)
PUT  /vault/keys/recovery {recoverySalt, recoveryWrappedDek}
     UPDATE vault_keys SET recovery_*, recovery_created_at = now() WHERE user_id = $uid
```

### 5.5 Vault recovery (forgot Master Password)
```
POST /vault/recovery/request          → issueCode(user, 'recover_vault') → 202
POST /vault/recovery/verify {code}    → verify code (5.1 rules)
     grant = base64url(randomBytes(32)); INSERT recovery_grants(user_id, sha256(grant), expires_at=now()+10min)
     SELECT recovery_salt, recovery_wrapped_dek_* FROM vault_keys (withUserTx)
     → 200 {grant, recoverySalt, recoveryWrappedDek}
     (client derives Recovery KEK, unwraps DEK locally, derives new KEK, re-wraps DEK)
POST /vault/recovery/complete {grant, kdf, kdfSalt, wrappedDek}
     g = recovery_grants WHERE token_hash=sha256(grant) AND user_id=$uid AND used_at IS NULL AND expires_at>now()
     none → RECOVERY_GRANT_EXPIRED (410)
     in one tx: UPDATE recovery_grants SET used_at=now(); UPDATE vault_keys SET kdf_*, wrapped_dek_*, key_version+1
```
Email verification alone never decrypts anything: the server only ever returns the *recovery-wrapped* DEK, which requires the user's offline Recovery Key.

### 5.6 Items (inside `withUserTx`)
```
GET    /vault/items        SELECT * FROM vault_items WHERE user_id=$uid ORDER BY updated_at DESC
POST   /vault/items        SELECT count(*) … ≥ 5000 → ITEM_LIMIT_REACHED; INSERT (id from client; PK conflict → CONFLICT)
PUT    /vault/items/:id    UPDATE … SET fields, version=version+1 WHERE id=$id AND user_id=$uid AND version=$v RETURNING *
                           0 rows → (exists? VERSION_CONFLICT : ITEM_NOT_FOUND)
DELETE /vault/items/:id    DELETE … WHERE id=$id AND user_id=$uid   0 rows → ITEM_NOT_FOUND
```

### 5.7 Account deletion
`DELETE /me {password}` → bcrypt verify → `DELETE FROM users WHERE id=$uid` (cascades to all tables) → 204.

---

## 6. Housekeeping job

In-process (`apps/api/src/jobs/cleanup.ts`), runs at startup and every 60 min:
```sql
DELETE FROM email_codes     WHERE expires_at < now() - interval '1 day';
DELETE FROM sessions        WHERE expires_at < now() OR revoked_at < now() - interval '1 day';
DELETE FROM recovery_grants WHERE expires_at < now() - interval '1 day';
DELETE FROM users           WHERE email_verified_at IS NULL AND created_at < now() - interval '7 days';
```

---

## 7. Plaintext canary (Phase 4 test)

Seed a user through the real extension crypto with known values (`canary-user@example.test`, `CanaryP@ss-9f3k`, `https://canary.example.test/login`), then:
1. `pg_dump --data-only securevault_test` must not contain the canary username, password, URL, or host in any encoding (UTF-8, Base64, hex).
2. API logs captured during the test must not contain them.

---

## 8. Extension-side storage (not in PostgreSQL)

For completeness, local data shapes are defined in `04_TRD.md` §5.3 (`chrome.storage.local` / `chrome.storage.session`) and §11.3 (`SiteRecord`, `CookieMeta`). No cookie or browsing data is ever written to this database.
