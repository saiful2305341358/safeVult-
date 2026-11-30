# 06 — Implementation Plan (atomic, dependency-ordered)

## How to use this file (agent + humans)

1. Pick the **first unchecked step whose dependencies are all checked**. Do exactly that one step per task/session unless the user says otherwise.
2. Read the doc sections the step references before coding.
3. A step is done only when its **Done when** criteria pass **and** `npm run typecheck && npm run lint && npm test` is green (from step 0.7 onward).
4. Then update this file: change `- [ ]` to `- [x]`, append ` — done YYYY-MM-DD` to the step line, and add a row to the **Progress log** at the bottom (what changed, files, any deviation). If a step had to change a spec, update the spec doc **and** add a Decision Log row in `04_TRD.md` §16.
5. Never skip ahead to a later phase. If a step is blocked, mark it `- [!]` with a one-line reason and stop to ask.

Legend: `[ ]` todo · `[x]` done · `[!]` blocked. **Developer:** one person (solo) does every step, so steps run **strictly in plan order** — no parallel tracks.

Calendar (proposal milestones M2–M5, 12 weeks, solo): Phase 0 → week 3 · Phase 1 → weeks 3–4 · Phase 2 → weeks 4–5 · Phase 3 → weeks 6–10 · Phase 4 → weeks 11–12.

---

## Phase 0 — Foundation (repo, tooling, skeletons)

- [x] **0.1** Root workspace — *Depends:* — · *Refs:* TRD §2.1–2.2, §2.7, §3, §3.1 — done 2026-11-25
  Create root `package.json` (private, `"type":"module"`, workspaces `packages/*`, `apps/*`, `engines.node`), `.nvmrc`, `.gitignore` (node_modules, .env, .output, .wxt, coverage, playwright-report), `.editorconfig`, `tsconfig.base.json`, `.prettierrc.json`, `eslint.config.js` (typescript-eslint `strictTypeChecked` + `no-floating-promises`), exact-pinned root devDependencies.
  *Done when:* `npm install` succeeds on Node 24.22.3; `npm run lint` and `npm run format -- --check` run cleanly on the empty repo.

- [x] **0.2** Local services — *Depends:* 0.1 · *Refs:* TRD §2.1, Schema §2 — done 2026-11-25
  `docker-compose.yml` (`postgres:18.7-alpine` on 5432 with named volume, `axllent/mailpit:v1.34.0` on 1025/8025), `docker/postgres/init.sql` exactly as Schema §2, root scripts `db:up`/`db:down`.
  *Done when:* `npm run db:up`; `psql` shows roles `securevault_owner`, `securevault_app` (NOBYPASSRLS) and DBs `securevault`, `securevault_test`; Mailpit UI loads at http://localhost:8025.

- [x] **0.3** `@securevault/shared` skeleton — *Depends:* 0.1 · *Refs:* TRD §3, §8.3, §15 — done 2026-11-25
  `constants.ts` (limits, timeouts, storage keys, AAD prefixes from TRD §9.1), `errors.ts` (`ErrorCode` union incl. extension-only codes, `AppError`, HTTP status map), `index.ts`, package `exports` → `./src/index.ts`, zod 4.6.7.
  *Done when:* unit tests cover `AppError` + status map; package imports work from another workspace.

- [x] **0.4** `@securevault/crypto` skeleton + encoding — *Depends:* 0.3 · *Refs:* TRD §9.2–9.3 — done 2026-11-25
  `encoding.ts`: base64, base64url, utf8, Crockford base32 encode/decode.
  *Done when:* tests pass for empty input, binary edge bytes, round trips, known vectors (`"foobar"` → `Zm9vYmFy`), Crockford decode mapping `O→0, I/L→1`.

- [x] **0.5** API skeleton — *Depends:* 0.3 · *Refs:* TRD §4.1, §8, §8.4 — done 2026-11-25
  `config.ts` (zod env, fail fast), `logger.ts` (pino, redaction), `app.ts` (`createApp(deps)`: helmet, `x-powered-by` off, `express.json({limit:'64kb'})`, request id, `Cache-Control: no-store`, `/api/v1/health`, 404 → `NOT_FOUND`, error handler → TRD §8.3 format), `server.ts`, `.env.example`, `dev` script with `tsx watch --env-file=.env`.
  *Done when:* supertest: `/api/v1/health` → 200 `{status:'ok'}`; unknown route → 404 error JSON; a thrown error → 500 `INTERNAL_ERROR` without stack.

- [x] **0.6** Extension skeleton — *Depends:* 0.3 · *Refs:* TRD §2.4, §4.2, §5.1–5.2, UI §1.3 — done 2026-11-25
  WXT 0.21.5 + `@wxt-dev/module-react` + Tailwind v4 (`@tailwindcss/vite`); `wxt.config.ts` manifest exactly per TRD §5.1; API base URL guard; entrypoints `background.ts`, `content.ts` (logs nothing in prod), `popup/` and `dashboard/` rendering "SecureVault" placeholder; icons 16/32/48/128.
  *Done when:* `npm run build:ext` succeeds; a test reads `.output/chrome-mv3/manifest.json` and asserts permissions, host_permissions, CSP, content-script config, `incognito: not_allowed`; extension loads unpacked in Chrome without errors; **UI QA browser ready:** create the git-ignored `.playwright-mcp/config.json` (Playwright MCP config: `browser.browserName: chromium`, `launchOptions.executablePath: /usr/bin/chromium`, persistent `userDataDir: .playwright-mcp/profile`, args `--disable-extensions-except=<abs path>/apps/extension/.output/chrome-mv3` and `--load-extension=<same>`), re-register the `playwright` MCP server with `--config` pointing to it, and confirm a screenshot of `chrome-extension://<id>/popup.html` (CLAUDE.md → Frontend rule 4).

- [x] **0.7** Test & check pipeline — *Depends:* 0.4, 0.5, 0.6 · *Refs:* TRD §3.1, §14 — done 2026-11-25
  Vitest projects for shared, crypto, api, extension (jsdom); `test`, `test:coverage`, `typecheck`, `check` (= typecheck + lint + test) root scripts.
  *Done when:* `npm run check` is green across all workspaces.

---

## Phase 1 — Database & Auth

- [x] **1.1** Migrations — *Depends:* 0.2, 0.5 · *Refs:* Schema §3 — done 2026-11-25
  `apps/api/scripts/migrate.ts` (node-pg-migrate programmatic runner, SQL files, `up|down|redo`, uses `DATABASE_MIGRATION_URL` or `TEST_DATABASE_MIGRATION_URL`), `migrations/0001_init.sql` **exactly** as Schema §3; root `db:migrate`, `db:reset`.
  *Done when:* `up` → `down` → `up` succeeds on both DBs; `\d+ vault_items` shows RLS enabled + forced and the policy.

- [x] **1.2** DB access layer + test harness — *Depends:* 1.1 · *Refs:* Schema §4.1, TRD §12.9–12.10 — done 2026-11-25
  `db/pool.ts` (app role), `db/tx.ts` (`withTx`, `withUserTx`), test helpers: migrate test DB once (global setup), `resetDb()` (owner connection `TRUNCATE … CASCADE`), `createTestApp()` with in-memory mail transport and fixed clock option.
  *Done when:* a test proves `withUserTx` sets `app.user_id` only inside the transaction (value empty after commit on the same pooled client).

- [x] **1.3** RLS isolation tests — *Depends:* 1.2 · *Refs:* Schema §4.2 — done 2026-11-25
  *Done when:* all five RLS tests in Schema §4.2 pass using the **app role**.

- [x] **1.4** Security primitives (server) — *Depends:* 0.5 · *Refs:* TRD §8.4 — done 2026-11-25
  `lib/tokens.ts` (32-byte base64url, SHA-256 hash), `lib/passwords.ts` (bcryptjs cost 12, `DUMMY_HASH`, byte-length check), `lib/codes.ts` (6-digit `randomInt`, HMAC with pepper, `timingSafeEqual`).
  *Done when:* unit tests: token length 43 & unique, hash 32 bytes; bcrypt hash matches Schema CHECK regex; code always 6 digits incl. leading zeros; HMAC compare constant-time API used.

- [x] **1.5** Email module — *Depends:* 0.5 · *Refs:* TRD §4.1, §13 — done 2026-11-25
  `email/mailer.ts` (Nodemailer SMTP transport from config; injectable test transport), `email/templates.ts` (verify_email, reset_password, recover_vault — subject + text + minimal HTML; code shown large; "expires in 10 minutes"; no links).
  *Done when:* test sends each template through the test transport; manual: a dev send appears in Mailpit.

- [x] **1.6** Auth DTO schemas — *Depends:* 0.3 · *Refs:* TRD §8.1–8.2 validation limits — done 2026-11-25
  In `shared/api.ts`: email (trim+lower, ≤254), account password (8–64 chars, ≤72 UTF-8 bytes), code, register/verify/resend/login/reset bodies, `UserDTO`, token response; all objects `.strict()`.
  *Done when:* boundary tests (7/8/64/65 chars, 72/73 bytes with multibyte chars, uppercase email normalized, unknown key rejected).

- [x] **1.7** Middleware — *Depends:* 1.2, 1.4, 1.6 · *Refs:* TRD §8.3–8.4, Schema §5.2 — done 2026-11-25
  `validate(schema, 'body'|'params')`, `rateLimits` (global 300/min/IP; auth & recovery 20/15 min/IP; disabled-by-config in tests except dedicated test), `requireAuth`, request id.
  *Done when:* tests for 400 field errors, 429 format, 401 for missing/malformed/unknown/expired/revoked/unverified tokens.

- [x] **1.8** Register + code issuing — *Depends:* 1.5, 1.7 · *Refs:* Schema §5.1 — done 2026-11-25
  `POST /auth/register`, `issueCode()` with 60 s cooldown and consumption of older codes.
  *Done when:* tests: new user → 202 + email captured; existing verified → 202 and no account change; existing unverified → password updated + new code; second request < 60 s → `RATE_LIMITED`; responses byte-identical for existing vs new email.

- [x] **1.9** Verify email + resend — *Depends:* 1.8 · *Refs:* Schema §5.1 — done 2026-11-26
  `POST /auth/verify-email`, `POST /auth/resend-code`.
  *Done when:* tests: correct code → 200 token + user `hasVault:false`; wrong → `CODE_INVALID` with `attemptsLeft`; 5 wrong → `CODE_ATTEMPTS_EXCEEDED`; expired (clock +11 min) → `CODE_EXPIRED`; code reuse fails; resend invalidates old code.

- [x] **1.10** Login + lockout — *Depends:* 1.9 · *Refs:* Schema §5.2 — done 2026-11-26
  *Done when:* tests: success returns token (DB stores only hash); wrong password → `INVALID_CREDENTIALS`; unknown email → same error and bcrypt still invoked (spy); 10 failures → `ACCOUNT_LOCKED` with `retryAfterSeconds`; unverified → 403 `EMAIL_NOT_VERIFIED` + new code emailed.

- [x] **1.11** Logout + `/me` — *Depends:* 1.10 — done 2026-11-26
  *Done when:* tests: logout revokes (subsequent call 401); `/me` returns `UserDTO` with `hasVault` reflecting `vault_keys` row; `last_used_at` updated at most every 10 min (fixed clock).

- [x] **1.12** Account password reset — *Depends:* 1.9 · *Refs:* Schema §5.3 — done 2026-11-26
  *Done when:* tests: request always 202; confirm with valid code changes hash, resets lockout, revokes **all** sessions; vault rows untouched.

- [x] **1.13** Account deletion — *Depends:* 1.11 · *Refs:* Schema §5.7 — done 2026-11-26
  *Done when:* tests: wrong password → `INVALID_CREDENTIALS`; correct → 204, user + codes + sessions + (later) vault rows gone, other users intact.

- [x] **1.14** Cleanup job — *Depends:* 1.2 · *Refs:* Schema §6 — done 2026-11-29
  *Done when:* test seeds expired/unverified rows and verifies only the right rows are deleted.

- [!] **1.15** Postman — auth — *Depends:* 1.13 — waiting on human (see Progress log)
  `postman/SecureVault.postman_collection.json` + environment (`baseUrl`, `token`) with all auth requests and test scripts capturing the token.
  *Done when:* collection runs green against a dev server (code read manually from Mailpit).

---

## Phase 2 — Core API & client crypto

- [x] **2.1** AEAD — *Depends:* 0.4 · *Refs:* TRD §9.1–9.2 — done 2026-11-30
  `random.ts`, `aead.ts` (`encryptField`, `decryptField`, `itemAad`).
  *Done when:* tests: round trip (ASCII, emoji, 2,048-char URL); ct length = utf8 length + 16; fresh IV each call (1,000 calls unique); flipped ct/iv/tag bit → `DECRYPT_FAILED`; wrong AAD (other item id / other field) → `DECRYPT_FAILED`.

- [x] **2.2** KDF — *Depends:* 2.1 · *Refs:* TRD §9.1, §14 — done 2026-11-30
  `kdf.ts`: Argon2id (hash-wasm, m=65536 KiB, t=3, p=1, 32 B) and PBKDF2-SHA256 (600,000) → non-extractable AES-GCM `CryptoKey`; internal `deriveBits` variants exported for tests only.
  *Done when:* PBKDF2 KAT (RFC 7914 §11, c=1, dkLen 64) passes; Argon2id regression vector committed; different salt → different key; runtime of Argon2id logged in test output.

- [x] **2.3** Key wrapping — *Depends:* 2.2 · *Refs:* TRD §9.1–9.2, §9.4 — done 2026-11-30
  `keys.ts`: `generateDek`, `wrapDek`, `unwrapDek`, `importDek` (non-extractable).
  *Done when:* tests: wrapped ct is 48 bytes; wrong password → `DECRYPT_FAILED`; wrong userId in AAD → `DECRYPT_FAILED`; `crypto.subtle.exportKey` on imported DEK rejects.

- [ ] **2.4** Recovery key — *Depends:* 2.3 · *Refs:* TRD §9.3
  *Done when:* tests: display format `^([0-9A-HJKMNP-TV-Z]{4}-){7}[0-9A-HJKMNP-TV-Z]{4}$`; parse accepts lower-case/spaces/missing dashes/`O`,`I`,`L`; single-char typo → `RECOVERY_KEY_TYPO`; recovery KEK unwraps a DEK wrapped with it.

- [ ] **2.5** Generator + strength — *Depends:* 2.1 · *Refs:* TRD §9.5–9.6
  *Done when:* tests: length bounds, each enabled class present, disabled classes absent, ambiguous chars never appear, 10,000-sample chi-square sanity (no class bias beyond tolerance); strength examples for each label + banned list.

- [ ] **2.6** Vault DTO schemas — *Depends:* 1.6 · *Refs:* TRD §8.1–8.2
  `EncField` (Base64 decode-length validation), `KdfParams` (literal values), `VaultKeysDTO`, keys/master/recovery bodies, `VaultItemDTO`, item create/update bodies.
  *Done when:* tests reject wrong IV length, oversize ct, bad Base64, non-literal KDF params, unknown keys.

- [ ] **2.7** Vault keys endpoints — *Depends:* 2.6, 1.11 · *Refs:* Schema §5.4
  `GET/POST /vault/keys`, `PUT /vault/keys/master`, `PUT /vault/keys/recovery` (all via `withUserTx`).
  *Done when:* tests: create → 201; second create → `VAULT_EXISTS`; GET without vault → `VAULT_NOT_FOUND`; master update with stale `keyVersion` → `VERSION_CONFLICT`; recovery update sets `recovery_created_at`; GET never returns recovery fields; `/me.hasVault` true after create.

- [ ] **2.8** Vault recovery endpoints — *Depends:* 2.7 · *Refs:* Schema §5.5
  *Done when:* tests: request emails `recover_vault` code; verify returns grant + recovery wrapper; complete with valid grant updates keys + marks grant used; reused/expired grant → `RECOVERY_GRANT_EXPIRED`; another user's grant rejected.

- [ ] **2.9** Vault items endpoints — *Depends:* 2.7 · *Refs:* Schema §5.6
  *Done when:* tests: CRUD happy paths; update stale version → `VERSION_CONFLICT`; unknown id → `ITEM_NOT_FOUND`; duplicate id → `CONFLICT`; 5,001st item → `ITEM_LIMIT_REACHED` (seed via owner connection); user B cannot see/modify A's items through the API.

- [ ] **2.10** Wire-format round trip — *Depends:* 2.3, 2.9
  Integration test: register → keys via `@securevault/crypto` → create item → GET → decrypt with a fresh unlock (derive KEK from password, unwrap DEK) → plaintext equals input.
  *Done when:* test passes for both `argon2id` and `pbkdf2-sha256`.

- [ ] **2.11** Postman — vault — *Depends:* 2.9
  Add vault keys, recovery, and items folders (with pre-generated sample ciphertext fixtures).
  *Done when:* full collection runs green.

- [ ] **2.12** Runtime message & cookie contracts — *Depends:* 2.6 · *Refs:* TRD §7, §11.3
  `shared/messages.ts` (every message in TRD §7 with payload/data schemas, `SessionState`, `Settings`, `PendingPrompt`), `shared/cookies.ts`.
  *Done when:* tests: every message type has a schema; invalid payloads rejected; `MessageType` union matches TRD table (test lists names explicitly).

---

## Phase 3 — UI integration (extension)

### 3A Background core
- [ ] **3.1** Messaging + router — *Depends:* 2.12 · *Refs:* TRD §6, §7
  `lib/messaging.ts` (`send<T>(type, payload)` returning typed data or throwing `AppError`), `background/router.ts` (sender classes PAGE/CONTENT, zod validation, per-tab rate limits, error mapping), `background/index.ts` registers listeners synchronously.
  *Done when:* tests (`wxt/testing` fake browser): PAGE-only messages rejected from content senders and vice versa; frameId ≠ 0 rejected; payload origin fields ignored; validation errors mapped; unknown type rejected.

- [ ] **3.2** Settings + session state — *Depends:* 3.1 · *Refs:* TRD §5.3–5.4, AppFlow §2
  *Done when:* tests: defaults; partial update; `session.changed` broadcast on each transition; broadcast without listeners doesn't throw; `storage.session.setAccessLevel('TRUSTED_CONTEXTS')` called at startup.

- [ ] **3.3** API client — *Depends:* 3.1 · *Refs:* TRD §6
  *Done when:* tests (mocked fetch): Bearer header; 10 s timeout → `NETWORK_ERROR`; API error JSON → `AppError` with same code; 401 → token cleared + state `signed_out`.

- [ ] **3.4** Auth service — *Depends:* 3.2, 3.3, 1.13 · *Refs:* TRD §7
  Handlers `auth.*`, `session.getState`.
  *Done when:* tests for each handler incl. `EMAIL_NOT_VERIFIED` path and logout clearing vault session.

- [ ] **3.5** Vault session — *Depends:* 3.4, 2.4 · *Refs:* TRD §5.3–5.4, §9.1
  `vault.setup` (DEK, Argon2id → fallback PBKDF2 only on throw, recovery wrapper, POST keys, returns display key), `vault.unlock` (`WRONG_MASTER_PASSWORD` on tag failure), `vault.lock`, idle alarm, `withDek`, `lastActivityAt` updates.
  *Done when:* tests: setup→lock→unlock round trip; wrong MP; SW "restart" simulation (clear module caches, keep session storage) still unlocked; idle alarm locks after timeout; `idleTimeoutMinutes=0` never idle-locks; browser restart simulation (clear session storage) → locked.

- [ ] **3.6** Vault service — *Depends:* 3.5, 2.9 · *Refs:* TRD §6, §7, AppFlow D12–D15
  `vault.list/getItem/getEncrypted/create/update/delete`, cache + origin index in `sv.vaultCache.v1`, duplicate detection (`DUPLICATE_ITEM` unless `force`), URL normalization (bare domain → `https://`), per-item `decryptError`.
  *Done when:* tests: CRUD updates cache and index; `getItem(reveal:false)` omits password; `getEncrypted` returns Base64 exactly as API; corrupted item → `decryptError` not crash; `VAULT_LOCKED` when locked.

- [ ] **3.7** Recovery service + change MP — *Depends:* 3.6, 2.8 · *Refs:* AppFlow D10, D17, D18
  *Done when:* tests: `recovery.complete` with right key unlocks and items still decrypt; wrong key → `WRONG_RECOVERY_KEY`; typo → `RECOVERY_KEY_TYPO` (no network call); `recovery.regenerate` makes the old key fail; `vault.changeMasterPassword` requires correct current MP and old MP stops working.

### 3B UI foundation
- [ ] **3.8** Design tokens + components — *Depends:* 0.6 · *Refs:* UI §1–§6, §9
  `tokens.css` (light/dark exactly as UI §1), `tailwind.css` (`@theme inline` mapping), pre-paint theme bootstrap, `theme.ts`, and all components in UI §6 with every listed state.
  *Done when:* component tests cover disabled/loading/error states and ARIA attributes; a dev-only `#/__components` gallery route renders all components in both themes (removed from production build).

- [ ] **3.9** Dashboard shell — *Depends:* 3.8, 3.2 · *Refs:* AppFlow §3, UI §7
  `createHashRouter` with all routes, guard (state home + `?next=`), `useSession` hook listening to `session.changed`, AuthLayout, AppLayout (sidebar, Lock now), toasts.
  *Done when:* tests: each state redirects correctly; lock event redirects to `#/unlock` with the right toast; unknown route → state home.

### 3C Dashboard screens
- [ ] **3.10** D1–D6 auth screens — *Depends:* 3.9, 3.4 · *Refs:* AppFlow §5 D1–D6
  *Done when:* component tests for validation messages, error codes → copy, resend countdown; manual: full register → verify → login works against dev API + Mailpit.

- [ ] **3.11** D7 Create Master Password + D8 Recovery Key — *Depends:* 3.10, 3.5 · *Refs:* AppFlow D7–D8
  *Done when:* tests: button disabled until ≥12 chars & match; strength meter labels; D8 Continue disabled until checkbox; download file content format; `sv.recoveryConfirmed.v1` set; direct navigation to `#/recovery-key` without state redirects.

- [ ] **3.12** D9 Unlock + D10 Recover vault — *Depends:* 3.11, 3.7 · *Refs:* AppFlow D9–D10
  *Done when:* tests: wrong MP clears field + message; `?next=` honored; recovery stepper validation (typo detection client-side), grant-expired path resets to step 1.

- [ ] **3.13** D11 Home + D12 All Passwords — *Depends:* 3.12, 3.6 · *Refs:* AppFlow D11–D12
  *Done when:* tests: empty, loading, list, search no-results; copy password calls `vault.getItem(reveal:true)` and schedules clipboard clear; delete confirm flow.

- [ ] **3.14** D13/D15 Add/Edit + D14 Detail — *Depends:* 3.13 · *Refs:* AppFlow D13–D15
  *Done when:* tests: URL normalization preview; duplicate warning + "Save anyway" sends `force:true`; `VERSION_CONFLICT` UI; Encrypted tab shows IV + ct for all 3 fields with copy; password hidden until Show.

- [ ] **3.15** D16 Generator — *Depends:* 3.8, 2.5 · *Refs:* AppFlow D16
  *Done when:* tests: last enabled toggle can't be disabled; length bounds; modal "Use this password" returns value to the form.

- [ ] **3.16** D17 Recovery + D18 Settings — *Depends:* 3.14, 3.7 · *Refs:* AppFlow D17–D18, TRD §5.2
  *Done when:* tests: theme switch applies `data-theme` and persists; auto-lock options saved; change-MP modal errors; delete-account requires password + `DELETE`; permissions text matches TRD §5.2.

### 3D Cookie tracker & popup
- [ ] **3.17** Cookie purpose database — *Depends:* 2.12 · *Refs:* TRD §2.6, §11.4–11.5
  Commit pinned CSV + LICENSE + NOTICE in `data/open-cookie-database/`; `scripts/build-cookie-db.ts`; generated JSON; `classifier.ts`.
  *Done when:* tests: exact (`_ga` → analytics/Google Analytics), wildcard prefix, heuristic (`PHPSESSID` → essential, `guessed:true`), unknown; category mapping for all 6 OCD categories; JSON ≤ 600 KB.

- [ ] **3.18** Site + cookie mapping — *Depends:* 3.17 · *Refs:* TRD §11.1–11.3
  `site.ts` (tldts, private domains), `cookie-reader.ts` (`toCookieMeta` drops `value`; partitioned flag; party; expiry).
  *Done when:* tests: `a.b.example.co.uk` → `example.co.uk`; `user.github.io` stays separate; IP/localhost; output objects have **no `value` key** (deep check); session vs persistent expiry.

- [ ] **3.19** Visit recorder + history store — *Depends:* 3.18, 3.2 · *Refs:* TRD §11.2, §11.6, AppFlow §7
  *Done when:* tests (fake browser events): commit → hosts collected → completed (2 s debounce, fake timers) → `SiteRecord` upserted; paused → nothing recorded; 500-site cap evicts oldest; prune removes > 30 days; serialized writes under concurrent events; tab close cleans `sv.tabs.v1`.

- [ ] **3.20** Cookie & history handlers — *Depends:* 3.19, 3.1 · *Refs:* TRD §7, §11.2
  `cookies.getForActiveTab` (incl. restricted detection), `history.list/get/clear`, `tracking.setPaused`.
  *Done when:* tests: chrome://, Web Store, extension page → restricted; search filter; clear empties storage.

- [ ] **3.21** Popup UI (P0–P3) + `ui.openDashboard` — *Depends:* 3.20, 3.8 · *Refs:* AppFlow §4, UI §3, §6.15
  *Done when:* component tests for every P1/P2 state in AppFlow §4; vault chip reflects state; `ui.openDashboard` focuses an existing dashboard tab instead of opening a duplicate; manual: popup renders ≤ 300 ms on a news site (dev timing log).

### 3E Autofill & capture
- [ ] **3.22** Form detector — *Depends:* 0.6 · *Refs:* TRD §10.1–10.2
  Fixtures in `test/fixtures/`: simple login, login without `<form>`, signup (2 passwords), `new-password`, identifier-first (email then password page), hidden honeypot password, zero-size field, `aria-hidden` container, delayed SPA render.
  *Done when:* detector returns the correct classification and fields for every fixture.

- [ ] **3.23** Autofill service — *Depends:* 3.6, 3.1 · *Refs:* TRD §10.3, §12.4–12.6
  *Done when:* tests: exact-origin only (`https://a.com` ≠ `https://www.a.com` ≠ `http://a.com` ≠ `https://a.com:8443`); `locked` state; `fill` re-checks origin and frameId; rate limit 10/min/tab.

- [ ] **3.24** Filler + content orchestration — *Depends:* 3.22, 3.23 · *Refs:* TRD §10.4, AppFlow §6 C1
  *Done when:* tests (jsdom): React-controlled input receives value (native setter + events); pre-typed fields not overwritten; single match fills on load and after delayed render; HTTP non-localhost page does nothing; highlight removed after 2 s.

- [ ] **3.25** Chooser + locked hint — *Depends:* 3.24, 3.8 · *Refs:* AppFlow C2–C3, UI §8
  `createShadowRootUi` (closed), `content.css`.
  *Done when:* tests: chooser keyboard navigation and fill on select; hint shows once per page and opens `#/unlock`; widgets don't affect page styles (shadow root).

- [ ] **3.26** Capture + save/update banner — *Depends:* 3.25 · *Refs:* TRD §10.5, AppFlow C4 + capture sequence
  `content/capture.ts`, `background/capture-service.ts`, `content/ui/save-banner.ts`.
  *Done when:* tests: submit/click/Enter triggers dedupe; save vs update vs none decisions; pending survives navigation in same tab and expires at 120 s; `capture.getPending` never returns the password; decision `save` creates the item; locked → `locked` response + toast, nothing stored.

- [ ] **3.27** Real-site smoke test — *Depends:* 3.26, 3.21, 3.16
  Manually test save + autofill + cookie popup on 10 real sites (list them in the Progress log: e.g. GitHub, Wikipedia, a university portal, Reddit, Amazon, Outlook, Facebook, Stack Overflow, a news site, a WordPress blog).
  *Done when:* results table recorded in the Progress log; each failure has an issue step added to Phase 4 (as 4.x-fix-N) or an explicit "won't fix (non-goal)" note.

---

## Phase 4 — Edge-case tests & hardening

- [ ] **4.1** E2E harness — *Depends:* 3.27 · *Refs:* TRD §14
  Playwright config: build extension, launch persistent Chromium context with `--disable-extensions-except` + `--load-extension`; fixture server on `http://localhost:5174` (login, signup, identifier-first, iframe-embedded login from `http://127.0.0.1:5175`, multi-account); Mailpit API helper to read codes; API started against `securevault_test`.
  *Done when:* a smoke spec opens the popup page and the dashboard page.

- [ ] **4.2** E2E onboarding — *Depends:* 4.1 · register → verify (code from Mailpit) → create vault → Recovery Key confirmed → home.
- [ ] **4.3** E2E save & autofill — *Depends:* 4.2 · banner save → reload → auto-filled; second account → chooser; changed password → update banner.
- [ ] **4.4** E2E security negatives — *Depends:* 4.3 · no fill in cross-origin iframe; no fill on different port; no fill into hidden honeypot; no fill on signup form; locked hint when locked; content script cannot read `storage.session` (assert API throws).
- [ ] **4.5** E2E lock & recovery — *Depends:* 4.3 · idle lock (test hook sets 1-min timeout + fake clock alarm trigger); new browser context → locked; unlock; forgot MP → recover with Recovery Key → items intact; regenerate key → old key rejected.
- [ ] **4.6** E2E cookie tracker — *Depends:* 4.1 · seed cookie `IDE` for domain `127.0.0.1` with `context.addCookies` (Chrome won't accept a third-party `SameSite=None` cookie over plain HTTP); fixture page on `localhost:5174` sets 1st-party cookies (`session_id`, `_ga`) and loads an image from `127.0.0.1:5175`; popup shows 3 cookies, correct party + categories; History lists the site; pause stops recording; clear empties; `chrome://extensions` → restricted message.
- [ ] **4.7** Plaintext canary — *Depends:* 4.3 · *Refs:* Schema §7 · `pg_dump` + API logs contain no canary values in UTF-8/Base64/hex.
- [ ] **4.8** API edge cases — *Depends:* 2.9 · rate-limit 429s; 64 KB body limit (413 mapped to `VALIDATION_ERROR`); unknown keys; malformed Base64; wrong IV length; concurrent updates (one wins, one `VERSION_CONFLICT`); 5,000-item cap.
- [ ] **4.9** Performance — *Depends:* 4.3, 4.6 · bench script: unlock with 200 items ≤ 2 s; autofill ≤ 500 ms p95 over 20 runs; popup ≤ 300 ms p95. Record numbers in Progress log.
- [ ] **4.10** Accessibility pass — *Depends:* 3.21, 3.16 · run `web-design-guidelines` on all UI files and `/impeccable audit` on every screen; UI §9 checklist on every screen (keyboard-only walkthrough, focus visible, labels, contrast spot-check in both themes); fix issues found.
- [ ] **4.11** Security review — *Depends:* 4.4, 4.7 · walk TRD §12 rules 1–16, record evidence (file:line or test name) per rule in Progress log; `npm audit --omit=dev` no high/critical.
- [ ] **4.12** Coverage & docs — *Depends:* 4.11 · coverage gates (crypto ≥ 90 %, API ≥ 80 %, background ≥ 70 %); `README.md` (prereqs, setup, run, load unpacked, demo script for evaluators incl. showing ciphertext in D14 and `psql`); Postman export final.
- [ ] **4.13** Usability test — *Depends:* 4.12 · 5 participants, tasks: create account, save a login via banner, autofill, find a site's advertising cookies; record success/time vs PRD §6.

---

## Progress log

| Date | Step | Summary of changes (files) | Deviations / notes |
|---|---|---|---|
| 2026-11-25 | docs | Created `docs/01–06`, `CLAUDE.md`, `.cursorrules` | Versions resolved from npm registry on this date |
| 2026-11-25 | tooling | Added `DESIGN.md` (mirrors 03_UI_Spec), skills `impeccable` + `web-design-guidelines` (`.claude/skills/`, `skills-lock.json`), Playwright MCP (local scope); CLAUDE.md frontend rules | Taste Skill installed then removed (marketing-site focus, no sliders in v2.5.1); step 0.6 + 4.10 extended for UI QA |
| 2026-11-25 | 0.1 | Root `package.json` (workspaces, engines, `lint`/`format` scripts), `package-lock.json`, `.nvmrc`, `.npmrc`, `.gitignore`, `.editorconfig`, `tsconfig.base.json`, `.prettierrc.json`, `.prettierignore`, `eslint.config.js`; 10 root devDependencies exact-pinned per TRD §2.2 | Added `.npmrc` (`save-exact`, `engine-strict`) and `.prettierignore` (Markdown specs excluded). Only `lint`/`format` scripts added; the other TRD §3.1 scripts are added in the steps that create their workspaces (0.2, 0.5, 0.6, 0.7). npm 11 `allowScripts` left esbuild's postinstall unapproved — esbuild/tsx verified working without it. `npm audit`: 0 vulnerabilities. |
| 2026-11-25 | docs | Project re-scoped to a **solo developer**: removed M1/M2 owners from all plan steps; PRD, CLAUDE.md updated; 12-week calendar unchanged | Decision D-11 |
| 2026-11-25 | 0.2 | `docker-compose.yml` (postgres:18.7-alpine + axllent/mailpit:v1.34.0, healthchecks, named volume `pgdata`), `docker/postgres/init.sql` (exactly Schema §2), root scripts `db:up` (`docker compose up -d --wait`) / `db:down` | Ports bound to 127.0.0.1 only; PG 18 volume mounted at `/var/lib/postgresql` (new PG 18 image layout); container superuser `postgres`/`postgres` (dev only, never used by the API); `restart: unless-stopped`. Verified: PG 18.7, roles non-superuser + `securevault_app` NOBYPASSRLS, both DBs owned by `securevault_owner`, scram TCP logins for both roles, Mailpit UI 200 + SMTP delivery test. |
| 2026-11-25 | 0.3 | `packages/shared`: `package.json` (exports → `./src/index.ts`, zod 4.6.7), `tsconfig.json` (no Node types) + `test/tsconfig.json`, `src/constants.ts` (crypto sizes, KDF params, AAD prefixes, limits, auth timings, extension/cookie-tracker values, storage keys, alarms), `src/errors.ts` (19 API + 9 extension codes, status map, `AppError`, guards), `src/index.ts`; tests `errors.test.ts`, `constants.test.ts` (17 tests; codes/statuses, AAD strings, KDF params, storage keys cross-checked against the spec docs) | New convention D-12 (`.js` relative imports; split tsconfigs). Cross-workspace import verified with a temporary probe workspace (Bundler + NodeNext type-check, tsx run), then removed. |
| 2026-11-25 | 0.4 | `packages/crypto`: `package.json` (depends on `@securevault/shared`), split tsconfigs, `src/encoding.ts` (`toBase64`/`fromBase64`, `toBase64Url`/`fromBase64Url`, `utf8Encode`/`utf8Decode`, `toCrockfordBase32`/`fromCrockfordBase32`, `CROCKFORD_ALPHABET`), `src/index.ts`; `test/encoding.test.ts` (57 tests: RFC 4648 vectors, empty + all 256 byte values, random round trips vs Node's encoder, Crockford vectors from an independent Python implementation, O→0 / I,L→1 mapping, strict rejection of malformed input) | Decoders are strict/canonical and throw `AppError('VALIDATION_ERROR')`; UTF-8 decode is fatal on malformed bytes. `hash-wasm` not installed yet (needed in step 2.2). npm quirk: installing into a brand-new workspace linked but didn't record the dependency — added to `package.json` explicitly. |
| 2026-11-25 | 0.5 | `apps/api`: `package.json` (express 5.3.0, helmet 8.3.0, pino 10.4.0, pino-http 11.0.0, zod 4.6.7; dev: supertest, types), `tsconfig.json` (NodeNext), `.env.example`, `src/config.ts` (zod env schema, `ConfigError`, production requires `TRUST_PROXY=true`), `src/logger.ts` (pino + redaction), `src/app.ts` (`createApp({config, logger, routers})`: request id, pino-http, helmet, no-store, 64 KB JSON, `/api/v1/health`, 404, error handler), `src/server.ts` (fail-fast config, graceful SIGTERM/SIGINT); root `dev:api` script; tests `app.test.ts`, `config.test.ts` (21 tests) | Request logs use custom serializers (id, method, path without query, status, route pattern, duration) so headers/bodies are never logged; redaction kept as second layer. Request id always server-generated (client `X-Request-Id` ignored). Body-parser errors → `VALIDATION_ERROR` with 400 (bad JSON) / 413 (too large). Local `apps/api/.env` created with a generated pepper (git-ignored). Manually verified: dev server health/404 via curl, SIGTERM exit 0, invalid env exits 1 without echoing secrets. |
| 2026-11-25 | 0.6 | `apps/extension`: `package.json` (wxt 0.21.5, @wxt-dev/module-react 1.2.2, vite 8.3.8, react/react-dom 19.3.1, tailwindcss + @tailwindcss/vite 4.3.5, @types/react*), `wxt.config.ts` (manifest per TRD §5.1, Tailwind plugin, API-URL guard), `scripts/api-base-url.ts`, `.env.example`, `tsconfig.json`, entrypoints `background.ts`, `content.ts`, `popup/`, `dashboard/` ("SecureVault" placeholders), `src/ui/theme/tailwind.css`, `public/icon/{16,32,48,128}.png` (teal shield); root `dev:ext`/`build:ext`; tests `manifest.test.ts` (8, reads built manifest), `api-base-url.test.ts` (13) | API-URL guard runs inside the manifest function (WXT loads `.env` after the config module); verified a real build fails for `http://api.example.com`. Loaded unpacked in Chromium 156: state ENABLED, 0 install/manifest/runtime errors, no console errors on popup/dashboard (light+dark). UI QA browser: git-ignored `.playwright-mcp/config.json`, `playwright` MCP re-registered with `--config`; standalone MCP run opened `chrome-extension://<id>/popup.html` and took a screenshot (in-session MCP tools pick up the new config after a Claude Code restart). Spec fix D-13: theme pre-paint bootstrap must be an external script (CSP blocks inline); CLAUDE.md rule 4 gained screenshot/resize/relaunch notes. |
| 2026-11-25 | 0.7 | Root `vitest.config.ts` (`test.projects` = shared, crypto, api, extension; v8 coverage over `packages/*/src`, `apps/*/src` → `coverage/`), per-workspace `vitest.config.ts` (`defineProject`; node for shared/crypto/api, jsdom + `WxtVitest({root})` for extension), `apps/extension/test/global-setup.ts` (runs `wxt build` once per run in a child process), `apps/extension/test/environment.test.ts` (jsdom + fake browser smoke test); root scripts `typecheck` (all workspaces + root `tsconfig.json`), `test`, `test:coverage`, `check`; extension `test` back to `vitest run`; jsdom 31.0.1 added to extension devDeps (TRD §2.4); config files added to tsconfig includes; `eslint.config.js` `allowDefaultProject` for `packages/*/vitest.config.ts` | New root `tsconfig.json` (Node types, only `vitest.config.ts`) so the root config is type-checked/linted. Package Vitest configs are linted via the default project (not added to browser-only `src` tsconfigs, keeping Node types out of shared/crypto `src`) and type-checked via `test/tsconfig.json`. `manifest.test.ts` now uses `node` environment and `path.join` — Vite rewrites `new URL(…, import.meta.url)` into a dev-server URL when the WXT plugin is active. `npm run check` green from a clean `.output`: 8 files, 118 tests; coverage 89.3 % lines overall. Earlier session was interrupted mid-step; verified no stray processes and a consistent install before continuing. |
| 2026-11-25 | 1.1 | `apps/api`: deps `pg` 8.23.1, `node-pg-migrate` 9.0.0, dev `@types/pg` 8.23.1 (TRD §2.5); `migrations/0001_init.sql` (extracted verbatim from Schema §3); `scripts/migrate.ts` (programmatic `runner`, `up`/`down`/`redo` + optional `count`/`all`, `--test` selects `TEST_DATABASE_MIGRATION_URL`, owner role only, table `pgmigrations`, single transaction, `checkOrder`); `migrate` script (`tsx --env-file-if-exists=.env`); `vitest.config.ts` forwards only `TEST_DATABASE_*` from `.env`/`.env.example` to API tests; `test/migrate.test.ts` (15 tests: SQL file === Schema §3 block, arg parsing, URL errors never echo values, migrated test DB has all tables, RLS enabled+forced on vault tables only, both policies scoped to `securevault_app`, app role has no access to `pgmigrations`); root `db:migrate`, `db:reset` | `db:reset` drops/recreates the dev DB through `docker compose exec … psql -U postgres` because `securevault_owner` has no CREATEDB (Schema §2); dev only. Verified manually: up → down → up on both DBs, `\d+ vault_items` shows "forced row security enabled" + `vault_items_owner_isolation`; re-running `up` is a no-op; `redo --test` works; `db:reset` recreates `securevault` owned by `securevault_owner`; app role sees 0 vault rows outside a tx and gets permission denied on `pgmigrations`. API tests now need `npm run db:up`. `npm audit --omit=dev`: 3 **moderate** (glob/minimatch via node-pg-migrate; only globs our fixed `migrations/` dir), no high/critical (TRD §12.16 OK). `npm run check` green: 9 files, 133 tests. |
| 2026-11-25 | 1.2 | `apps/api/src/db/pool.ts` (`createPool`: app role, max 10, 5 s connect timeout, `application_name`, idle-client `error` listener logging message only), `src/db/tx.ts` (`withTx`, `withUserTx` per Schema §4.1), `src/lib/time.ts` (`Clock`, `systemClock`), `src/email/mailer.ts` (`Mailer`/`OutgoingMail` interface only), `src/server.ts` creates the pool and ends it on shutdown; tests: `test/test-env.ts` (TEST_* URLs from env → `.env` → `.env.example`), `test/global-setup.ts` (migrates `securevault_test` once per run), `vitest.config.ts` (`globalSetup`, `fileParallelism: false`), `helpers.ts` (`resetDb` via owner `TRUNCATE … CASCADE`, `testPool`, `fixedClock`, `memoryMailer`, `createTestApp({now, config, routers})`), `db.test.ts` (15 tests) | **Done-when proven:** with a 1-client pool, `app.user_id` = user inside `withUserTx`, empty (and `app_current_user_id()` NULL) after COMMIT and after ROLLBACK on the same backend pid. Extra hardening found by tests: a connection that dies mid-transaction made the checked-out `pg` client emit an unhandled `'error'` (would crash the API) — `withTx` now listens on the client while checked out and discards it (`release(true)`). `withUserTx` rejects non-UUID ids before taking a connection. `createApp` signature unchanged: feature routers get `{pool, clock, mailer}` from their factories (`createTestApp` passes deps to a `routers` callback). Mailer interface added now so the harness can inject the in-memory transport; the SMTP implementation stays in step 1.5. `migrate.test.ts` relies on the global setup instead of migrating itself. `npm run check` green: 10 files, 148 tests. |
| 2026-11-25 | 1.3 | `apps/api/test/rls.test.ts` (8 tests, all as `securevault_app`): role is non-superuser + NOBYPASSRLS; (1) SELECT without WHERE returns only own `vault_items`/`vault_keys`; by-id SELECT of other user's item → 0 rows; (2) UPDATE/DELETE of B's item and keys as A → 0 rows, B intact; (3) INSERT item owned by B as A → RLS error; UPDATE moving own row to B and inserting keys for B → RLS error; (4) no `app.user_id` → both tables read 0 rows, INSERT fails, DELETE affects 0; (5) deleting user A (no `app.user_id`) cascades A's keys + items, B's untouched | Fixtures are seeded through `withUserTx` as each user, so the policies' positive path is exercised too. Checks cover both vault tables, not only `vault_items`. Mutation check: with `ALTER TABLE vault_items DISABLE ROW LEVEL SECURITY` on the test DB, 7/8 tests failed (only the role check passed); restored with `migrate redo --test`. Verification of A's rows being gone after delete reads through A's own RLS scope (the owner role sees nothing under FORCE RLS). `npm run check` green: 11 files, 156 tests. |
| 2026-11-25 | 1.4 | `apps/api`: dep `bcryptjs` 3.0.3 (TRD §2.5); `src/lib/tokens.ts` (`generateToken` 32 B → 43-char base64url, `hashToken` SHA-256 → 32-byte Buffer, `isTokenFormat`), `src/lib/passwords.ts` (`hashPassword` cost 12, refuses empty / > 72 UTF-8 bytes; `verifyPassword(pw, hash \| null)` always runs one `bcrypt.compare`, against hard-coded `DUMMY_HASH` for unknown users or over-long input; `BCRYPT_HASH_PATTERN`, `fitsBcrypt`), `src/lib/codes.ts` (`generateCode` via `randomInt(0, 1_000_000)` zero-padded, `hmacCode` hex HMAC-SHA256 keyed by hex-decoded pepper over `purpose:userId:code`, `verifyCode` shape checks + `timingSafeEqual`); tests `tokens.test.ts`, `passwords.test.ts`, `codes.test.ts` (36 tests) | Test vectors computed independently in Python (SHA-256 `abc`, HMAC over a fixed pepper/user/code). bcrypt hash inserted into the real `users` table to prove the Schema CHECK accepts it. `bcrypt.compare` and `crypto.timingSafeEqual`/`randomInt` observed via `vi.mock` wrappers (ESM namespaces can't be spied). `DUMMY_HASH` = cost-12 hash of a discarded random secret (constant avoids a startup hash). `verifyPassword` rejects > 72-byte input even when the first 72 bytes match (no silent truncation). Config tightened: `CODE_PEPPER` must be whole hex bytes (even length, ≥ 64 chars) — an odd trailing digit would be silently dropped from the HMAC key; still matches TRD §4.1 "≥ 32 bytes", test added. `npm audit --omit=dev` unchanged (3 moderate via node-pg-migrate). `npm run check` green: 14 files, 192 tests. |
| 2026-11-25 | 1.5 | `apps/api`: deps `nodemailer` 10.6.1, dev `@types/nodemailer` 8.0.2 (TRD §2.5); `src/email/mailer.ts` (`Mailer`/`OutgoingMail`, `MailTransport` seam, `createSmtpTransport(config)` — host/port, implicit TLS on 465, `requireTLS` in production, auth only when `SMTP_USER` set, 10/10/20 s timeouts, Nodemailer logging off; `createMailer(config, transport?)` sends from `SMTP_FROM`; `sendCodeEmail`), `src/email/templates.ts` (`renderCodeEmail(purpose, code)` for verify_email / reset_password / recover_vault: subject + text + minimal inline-styled HTML, code in 32 px monospace, "This code expires in 10 minutes.", ignore line; reset notes Master Password unaffected, recovery notes Recovery Key needed; no links/images/scripts; refuses non-6-digit codes; HTML escaped); `test/email.test.ts` (17 tests via Nodemailer `jsonTransport` + `streamTransport`) | Code deliberately kept **out of subjects** (they appear in notifications and mail logs). Expiry minutes derived from `AUTH.codeLifetimeMs`. HTML colours are the light-theme token values from UI §1.1 written inline (email clients ignore external CSS; not extension UI). New email copy in sentence case (no AppFlow copy exists for emails). Manual check: sent all three templates via real SMTP with the dev `.env` → all arrived in Mailpit from `SecureVault <no-reply@securevault.local>` with correct subjects and codes; test messages then deleted. Mailer is not wired into `server.ts` yet (first sender is step 1.8). `npm audit --omit=dev`: unchanged, 3 moderate. `npm run check` green: 15 files, 209 tests. |
| 2026-11-25 | 1.6 | `packages/shared/src/api.ts` (exported from `index.ts`): `emailSchema` (string → trim → lower-case → ≤ 254 → `z.email()`), `accountPasswordSchema` (8–64 code points **and** ≤ 72 UTF-8 bytes, not trimmed), `codeSchema` (`^\d{6}$`), `resendPurposeSchema` (`verify_email` \| `reset_password`), `tokenSchema`; strict bodies `registerBodySchema`, `verifyEmailBodySchema`, `resendCodeBodySchema`, `loginBodySchema`, `passwordResetRequestBodySchema`, `passwordResetConfirmBodySchema`; strict `userDtoSchema`, `tokenResponseSchema`; inferred types; helpers `charCount`, `utf8ByteLength` (TextEncoder, browser-safe); `VALIDATION_MESSAGES`; `test/api.test.ts` (34 tests) | **Done-when covered:** 7/8/64/65 chars; 72 vs 73 bytes with `€` (3-byte) text; uppercase + padded email normalized; unknown key → `unrecognized_keys` on every body. Normalize-then-validate is deliberate: zod 4 `z.email().trim()` validates before trimming. "Characters" are Unicode code points (emoji = 1), matching what users count. Password error uses the AppFlow D2 copy "Use 8–64 characters." for both the char and byte limits; email/code messages are new sentence-case copy ("Enter a valid email address.", "Enter the 6-digit code."). Login uses the same password rules as register. `DELETE /me {password}` body left for step 1.13. `npm run check` green: 16 files, 243 tests. |
| 2026-11-25 | 1.7 | `apps/api`: dep `express-rate-limit` 8.7.5 (TRD §2.5); `src/middleware/validate.ts` (`validate(schema, 'body'\|'params')` → parsed value replaces input; 400 `VALIDATION_ERROR` "Some fields are invalid." with `details.fieldErrors` + optional `formErrors`), `rate-limits.ts` (`createRateLimits`: global 300/min/IP, `POST /auth/*` 20/15 min/IP, `/vault/recovery/*` 20/15 min/IP; draft-7 `RateLimit-*` headers + `Retry-After`; 429 via error handler as `RATE_LIMITED` "Too many attempts. Try again in a minute." with `details.retryAfterSeconds`), `require-auth.ts` (`requireAuth({pool, clock})`: `Bearer` case-insensitive + 43-char base64url, session lookup by SHA-256 hash joined to verified user, not revoked, `expires_at > clock.now()`, `last_used_at` touched only when > 10 min old; uniform 401 `UNAUTHORIZED` "Authentication required." + `WWW-Authenticate`; `getAuth(req)` via WeakMap), `request-id.ts` + `error-handler.ts` (moved out of `app.ts`, unchanged behaviour); `app.ts` mounts limits before body parsing; tests: `middleware.test.ts` (25), helpers `insertUser`/`insertSession`/`FAKE_PASSWORD_HASH`, `createTestApp({ rateLimit })` (off by default) | Spec addition D-14 (TRD §8.3 + §16): `formErrors` for errors with no field (unknown keys, missing body); rate limiting disabled via an app option rather than a new env var. `/auth` POST and `/vault/recovery` have **separate** 20/15-min budgets. `requireAuth` compares expiry/touch against the injected clock (Schema §5.2 pseudo-SQL uses `now()`; same semantics, testable with `fixedClock`). The last_used_at touch (listed in step 1.11) is implemented here because Schema §5.2 places it in `requireAuth`; 1.11 still adds its endpoint-level test. A shell heredoc edit was blocked by the CLI safety check (`$`-heavy text, no deletion involved) and redone with the file-edit tool. `npm run check` green: 17 files, 268 tests. |
| 2026-11-25 | 1.8 | `apps/api`: `src/deps.ts` (`ServiceDeps` {config, logger, pool, clock, mailer}); `src/modules/auth/email-codes.ts` (`issueCode(client, deps, user, purpose)`: 60 s per-(user, purpose) cooldown → `RATE_LIMITED` + `retryAfterSeconds`, consumes older unconsumed codes, stores HMAC with 10-min expiry, times from injected clock; `deliverCode` sends after commit without blocking the response, failures logged with userId + purpose only), `repo.ts` (`findUserByEmailForUpdate`, `insertUnverifiedUser` `ON CONFLICT DO NOTHING`, `updatePasswordHash`), `service.ts` (`register`), `routes.ts` (`createAuthRouter`: `POST /auth/register` → `validate(registerBodySchema)` → 202 `{}`); `server.ts` builds deps (SMTP mailer, system clock) and mounts the auth router; `test/register.test.ts` (20 tests) | **No DB migration** (uses Schema §3 tables). Enumeration hardening beyond the Done-when: bcrypt hash computed on every path (incl. verified no-op) and email delivered after the response, so neither body, headers, nor timing reveal account state; new/unverified/verified responses compared byte-for-byte (status, body, headers minus request id/date). Password update for an unverified user is applied only if the cooldown passes (transaction rolls back on `RATE_LIMITED`). User row locked `FOR UPDATE` + insert `ON CONFLICT` → concurrent registrations of one email yield one user and one code (others 429). Codes for other purposes are neither consumed nor counted toward this cooldown. Spec tension noted (not changed): the required < 60 s `RATE_LIMITED` reveals that an *unverified* sign-up for that email happened within the last minute; verified and unknown emails never return it. Manual E2E with the real server + Mailpit + dev DB: 202 → 429 (`retryAfterSeconds: 60`) → 400; one email received; row lower-cased, unverified, `$2b$12$`, 64-hex HMAC, 10-min TTL; server log free of password/code/email; test data removed. Step 1.7 was also committed at the start of this session (`2bdba90`). `npm run check` green: 18 files, 288 tests. |
| 2026-11-26 | 1.9 | `apps/api`: `src/modules/auth/email-codes.ts` adds `checkCode(client, deps, userId, purpose, code)` (locks latest unconsumed code; missing/expired → `CODE_EXPIRED`; attempts ≥ 5 → `CODE_ATTEMPTS_EXCEEDED`; constant-time HMAC compare; miss → attempts+1 → `CODE_INVALID` `details.attemptsLeft`; match → consumed) returning a `CodeCheck` result instead of throwing so the attempt counter commits before the error is raised — reusable by 1.12 and 2.8; `sessions.ts` (`createSession`: 32-byte token, SHA-256 stored, 30-day expiry, user agent ≤ 512); `repo.ts` (`markEmailVerified`, `loadUserDto` — `hasVault` via `vault_keys`, run in `withUserTx`); `service.ts` (`verifyEmail`, `resendCode`), `routes.ts` (`POST /auth/verify-email` → 200 `TokenResponse`, `POST /auth/resend-code` → 202 `{}`). Tests `test/verify-email.test.ts` (23). Interpretations: the 5th wrong code returns `CODE_ATTEMPTS_EXCEEDED` directly (not `CODE_INVALID` with 0 left); unknown or already-verified email on verify → `CODE_EXPIRED` (no active code, per Schema §5.1); resend issues `verify_email` only for unverified users and `reset_password` only for verified users, otherwise silent 202; cooldown still answers `RATE_LIMITED` as on register. Code expires at exactly `expires_at` (≤ now). |
| 2026-11-26 | 1.10 | `apps/api`: `repo.ts` (`findUserForLogin`, `recordFailedLogin` — one atomic UPDATE: count+1, at 10 → `locked_until = now + 15 min` and count 0, no-op while locked; `recordSuccessfulLogin` — clears count/lock only if not locked, so a lock set concurrently wins; `activeLockUntil`); `service.ts` (`login`, shared `tokenResponse` helper now also used by `verifyEmail`; `ACCOUNT_LOCKED` 423 "Too many failed attempts. Try again in {m} minutes." + `retryAfterSeconds`; `INVALID_CREDENTIALS` 401 "Email or password is incorrect."; `EMAIL_NOT_VERIFIED` 403 + verify_email code emailed after commit); `routes.ts` (`POST /auth/login` → 200 `TokenResponse`). Tests `test/login.test.ts` (14; bcrypt spied via `vi.mock('bcryptjs')`, failure loops stub `compare` → false for speed). Choices: bcrypt runs outside any transaction (no row lock held ~250 ms); lock checked before bcrypt (Schema §5.2 order); the 10th failure answers `INVALID_CREDENTIALS` and the next attempt gets `ACCOUNT_LOCKED`; failures on unverified accounts count too; unverified login inside the 60 s code cooldown still answers `EMAIL_NOT_VERIFIED` (no email) rather than `RATE_LIMITED`, so the client still navigates to D3. |
| 2026-11-26 | 1.11 | `apps/api`: new `src/modules/account/` (TRD §3): `repo.ts` (`loadUserDto` moved here from `auth/repo.ts`; auth's `tokenResponse` imports it), `routes.ts` (`GET /me` behind `requireAuth` → 200 `UserDTO`, read in `withUserTx` so `hasVault` sees only the caller's `vault_keys` row); `auth/repo.ts` `revokeSession` (only if not yet revoked), `auth/service.ts` `logout`, `auth/routes.ts` `POST /auth/logout` (`requireAuth`) → 204; `server.ts` mounts the account router. Tests `test/me-logout.test.ts` (8): hasVault false/true, RLS isolation of hasVault, 401 without/unknown token, `last_used_at` touched at most every 10 min (fixed clock), logout revokes → later calls 401, other sessions unaffected. No deviations. |
| 2026-11-26 | 1.12 | `apps/api`: `auth/repo.ts` (`resetPasswordAndLockout` — new hash, `failed_login_count = 0`, `locked_until = NULL`; `revokeAllSessions` — live sessions only, earlier revocation times kept); `auth/service.ts` (`requestPasswordReset` — reset_password code only for verified accounts, else silent 202; `confirmPasswordReset` — bcrypt before the tx, then `checkCode` from 1.9, hash + lockout reset + revoke all sessions in one tx → 204; unknown/unverified email → `CODE_EXPIRED`); `auth/routes.ts` (`POST /auth/password-reset/request` → 202 `{}`, `POST /auth/password-reset/confirm` → 204). Test helpers: `insertVaultKeys` / `insertVaultItem` moved into `test/helpers.ts` (RLS-scoped), `me-logout.test.ts` now uses them. Tests `test/password-reset.test.ts` (17), incl. vault rows compared byte-for-byte under the owner's RLS scope before/after, and login with new vs old password after a lockout. Choice: the request's 60 s cooldown answers `RATE_LIMITED` (TRD §8.2 lists it), same trade-off as register/resend. |
| 2026-11-26 | 1.13 | `packages/shared`: `deleteAccountBodySchema` (`{password}` strict, account-password rules) + `DeleteAccountBody` (TRD §8.2 body; was missing from 1.6) with tests. `apps/api`: `account/service.ts` (`getMe`, `deleteAccount` — bcrypt check outside any tx, then `DELETE FROM users` in `withUserTx` so the cascade into RLS vault tables runs under the owner's scope); `account/repo.ts` (`findPasswordHash`, `deleteUser`); `account/routes.ts` (`DELETE /me` behind `requireAuth` + `validate` → 204). Tests `test/delete-account.test.ts` (8): per-table footprint (users, email_codes, sessions, recovery_grants, vault_keys, vault_items — vault read under the user's RLS scope) full → gone; second user untouched; token 401 afterwards; wrong password → 401 `INVALID_CREDENTIALS`, nothing deleted. Choices: wrong passwords on `DELETE /me` don't feed the login lockout (caller already holds a session); the route has only the global 300/min rate limit (TRD §8.4 auth limiter covers `POST /auth/*` and `/vault/recovery/*` only). |
| 2026-11-29 | 1.14 | `apps/api`: new `src/jobs/cleanup.ts` — `runCleanup(pool, now)` runs the four Schema §6 DELETEs in one `withTx` and returns per-table counts; `startCleanupJob({pool, clock, logger}, intervalMs = 60 min)` runs once at startup then hourly (unref'd timer, passes never overlap, failures logged as error name + message only, retried next tick), `stop()` clears the timer and awaits a running pass. `src/server.ts` starts it after listen and stops it before `pool.end()` on shutdown. Tests `test/cleanup.test.ts` (7): each table seeded on both sides of its cut-off (exact boundary rows kept); stale unverified user deleted with codes, sessions and seeded vault rows (cascade reaches RLS tables); verified and recent unverified users kept; empty run → zeros; job runs at start + each interval and stops; failing pool → logged, keeps running. | Cut-offs are computed from the injected `Clock` and passed as parameters instead of SQL `now()` (same semantics, testable with a fixed clock); retention constants live in the job file (server-only). Verified live: `npm run dev`-style start logs `cleanup job finished` with zero counts; SIGINT exits 0. `npm run check` green: 24 files, 367 tests. |
| 2026-11-30 | 1.15 | `postman/SecureVault.postman_collection.json` reviewed against TRD §8.2: all 10 auth endpoints present (health, register, resend-code, verify-email, login, logout, GET /me, password-reset request/confirm, DELETE /me); every request asserts status, error responses assert `error.code`, token captured from verify/login into `{{token}}`, only environment variables (no hard-coded tokens/emails). Added: `Register — invalid body (400)` (`VALIDATION_ERROR` with `fieldErrors` + `formErrors`), `Verify email — wrong code (400)` (`CODE_INVALID`, `attemptsLeft` 4) and a collection-level test asserting `Cache-Control: no-store` on every response (15 requests). Verified the same flow live with curl + Mailpit REST API against `npm run dev:api` (dev DB): 21/21 checks passed, codes read via `GET /api/v1/search?query=to:<email>`; API log grep for passwords/codes → 0 hits. | **Waiting on human — run the collection in Postman:** (1) `npm run db:up` and `npm run dev:api`. (2) In Postman import `postman/SecureVault.postman_collection.json` and `postman/SecureVault.postman_environment.json`; select environment "SecureVault (local)"; set `email` to an address not used before (e.g. `postman+1@example.com`). (3) Run folder **1 Register** (the resend request may answer 429 inside the 60 s cooldown — accepted). (4) Open http://localhost:8025, copy the newest 6-digit code for that email into env var `code`. (5) Run folder **2 Verify & session**. (6) Copy the newest "reset" code from Mailpit into `resetCode`. (7) Run folder **3 Reset & delete**. Expect all tests green; paste the run summary back. Newman is not a project dependency, so it was not used. Environment note for this session: container had Node 22 + no Docker daemon — started `dockerd` and used a local Node 24.22.3 tarball (`.nvmrc`); no repo changes for that. |
| 2026-11-30 | 2.1 | `packages/crypto`: `src/errors.ts` (`CryptoError extends AppError`, codes `DECRYPT_FAILED` / `RECOVERY_KEY_TYPO` / `VALIDATION_ERROR`, fixed messages), `src/bytes.ts` (internal `bufferSource` narrowing for Web Crypto types, `wipe`), `src/random.ts` (`randomBytes` chunked at 65,536 B, `randomUUID`), `src/aead.ts` (`EncFieldBytes`, internal `aesGcmEncrypt`/`aesGcmDecrypt` reused by keys.ts, `encryptField`, `decryptField`, `itemAad` using `AAD.itemPrefix` from shared); `test/aead.test.ts` (25 tests): round trips ASCII / emoji / exactly-2,048-char URL / empty; ct = UTF-8 len + 16, IV 12 B; 1,000 calls → 1,000 unique IVs and ciphertexts; flipped bit in ct body, tag, IV; wrong AAD item id / field; wrong key; truncated ct, wrong IV length → all `DECRYPT_FAILED`; non-UTF-8 plaintext → `DECRYPT_FAILED`. | `CryptoError` (named in TRD §9.2) is an `AppError` subclass so the router maps it like any other code. All decrypt failures (incl. malformed lengths and invalid UTF-8) collapse to one `DECRYPT_FAILED` with a fixed message — no oracle. Plaintext byte buffers are zeroed after use (TRD §9.4). Mutation checks: constant zero IV → the 1,000-unique-IV test fails; AAD ignored in encrypt+decrypt → both wrong-AAD tests fail; restored. `npm run check` green: 25 files, 392 tests. |
| 2026-11-30 | 2.2 | `packages/crypto`: dep `hash-wasm` 4.13.0 (TRD §2.3, exact; recorded in `package.json`); `src/kdf.ts` — `KdfParams` (= shared `KDF_ARGON2ID` \| `KDF_PBKDF2`), `isSupportedKdf` (only the exact TRD §9.1 parameter sets, no extra keys), `deriveKek` (16-byte salt required → non-extractable AES-256-GCM key, raw bits zeroed), test seams `deriveKekBits`, `argon2idBits`, `pbkdf2Bits`, internal `importAesKey` (non-extractable, reused by keys/recovery). `test/kdf.test.ts` (11 tests): RFC 7914 §11 PBKDF2 KAT (c=1, dkLen 64); production PBKDF2 (600,000) vector; two Argon2id regression vectors generated with argon2-cffi 25.1.0 `hash_secret_raw` (Type.ID, v0x13, m=65536, t=3, p=1, 32 B; inputs + outputs committed in the test); different salt → different output (both KDFs); KEK non-extractable (`exportKey` rejects), usages encrypt/decrypt; salt 0/15/17 B and 9 tampered KDF records rejected; UTF-8 password encoding. | Measured in Node 24 (this container): **Argon2id 339 ms**, PBKDF2-600k 105 ms; whole KDF file 1.9 s, per-test timeout raised to 60 s. The RFC text host (rfc-editor/ietf) was blocked by the sandbox network, so the RFC 7914 vector was cross-checked with three independent implementations (Python `hashlib.pbkdf2_hmac`, OpenSSL 3 `openssl kdf PBKDF2`, Node `pbkdf2Sync`) — all identical; recheck against the RFC text when online. hash-wasm throws on an empty password — unreachable (Master Password ≥ 12 chars validated before derivation) but note it would trigger the PBKDF2 fallback; test documents it. Downgrade protection (`isSupportedKdf`) is an addition: a tampered `vault_keys.kdf` record can't lower the work factor. Mutation checks: accept any PBKDF2 iteration count → downgrade test fails; `extractable:true` → exportKey test fails; restored. `npm run check` green: 26 files, 403 tests. |
| 2026-11-30 | 2.3 | `packages/crypto/src/keys.ts`: `generateDek` (32 random B), `dekAad(userId)` / `dekRecoveryAad(userId)` (shared `AAD` prefixes), `wrapDek` (refuses non-32-B DEK), `unwrapDek` (48-B ct required, 32-B plaintext required, every failure → `DECRYPT_FAILED`), `importDek` (non-extractable AES-GCM via `importAesKey`). `test/keys.test.ts` (13 tests): wrapped ct 48 B / IV 12 B; right KEK round trip; wrong password → `DECRYPT_FAILED`; wrong userId in AAD → `DECRYPT_FAILED`; master wrapper rejected under the recovery AAD; tampered / truncated wrapper; non-32-B DEK refused; `exportKey` raw + jwk reject on imported DEK; re-imported DEK decrypts earlier ciphertext (SW-restart scenario); wrong key size rejected. | AAD helpers added to crypto (not in the TRD §9.2 signature list) so callers never assemble AAD strings by hand. KEKs in this file use PBKDF2 for speed (Argon2id KEKs are exercised in kdf.test.ts and the 2.10 round trip). Mutation check: `dekAad` without the userId → AAD + wrong-user tests fail; restored. `npm run check` green: 27 files, 416 tests. |
