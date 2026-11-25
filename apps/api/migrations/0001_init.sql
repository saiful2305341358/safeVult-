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
