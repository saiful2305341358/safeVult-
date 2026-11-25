-- SecureVault local database bootstrap (05_Schema.md §2).
-- Runs once, when the postgres container's data volume is first created.
-- Development credentials only — production passwords come from secrets, never 'devpass'.

-- Owner: runs migrations, owns all objects. Never used by the running API.
CREATE ROLE securevault_owner LOGIN PASSWORD 'devpass';
-- App: used by the API at runtime. Cannot bypass RLS, cannot create objects.
CREATE ROLE securevault_app LOGIN PASSWORD 'devpass'
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS NOREPLICATION;

CREATE DATABASE securevault      OWNER securevault_owner;
CREATE DATABASE securevault_test OWNER securevault_owner;
