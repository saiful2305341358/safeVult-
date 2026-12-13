# 04 — Technical Requirements Document (TRD)

Everything in this file is **locked**. Do not add, remove, or upgrade a dependency, change a protocol, or alter a crypto parameter without (1) asking the user and (2) recording the change in §16 Decision Log.

Versions were resolved from the npm registry / official sources on **2026-11-25**. Pin them **exactly** (no `^`/`~`) in every `package.json`; commit `package-lock.json`.

---

## 1. Architecture overview

```
┌──────────────────────────── Chrome (MV3 extension, TypeScript) ────────────────────────────┐
│                                                                                             │
│  popup.html (React)         dashboard.html (React, hash router)        content script (TS)  │
│  Cookie views, status   ─┐  Auth, vault CRUD, generator, settings ─┐   form detect, fill,   │
│                          │                                         │   save banner (Shadow)  │
│                          ▼                                         ▼            │           │
│                 ┌────────────────── background service worker ─────────────────┐│           │
│                 │ message router (zod-validated, sender-checked)  ◄────────────┘│           │
│                 │ vault-session (DEK in storage.session) · api-client           │           │
│                 │ autofill service · capture service · cookie tracker · alarms  │           │
│                 └───────┬──────────────────────────────┬────────────────────────┘           │
│                         │ HTTPS JSON (Bearer token)    │ chrome.cookies / webRequest /       │
│                         │ ciphertext only              │ webNavigation / storage.local       │
└─────────────────────────┼──────────────────────────────┴──────────────────────────────────────┘
                          ▼
            Node.js 24 + Express 5 REST API  ──SMTP──►  Mailpit (dev) / SMTP provider
                          │  pg (app role, RLS enforced)
                          ▼
                    PostgreSQL 18
```

Core invariants (repeated in §12):
1. Only the background service worker holds the DEK, the auth token, and talks to the API.
2. The API and DB receive only ciphertext for URL/username/password and only wrapped keys.
3. Cookie data and visit history stay in `chrome.storage.local`; cookie **values** are never read into any data structure that outlives the mapping function.

---

## 2. Locked tech stack

### 2.1 Runtimes & services
| Item | Version | Notes |
|---|---|---|
| Node.js | **24.22.3** (LTS "Krypton") | `.nvmrc` = `24.22.3`; `engines.node` = `>=24.22.3 <25` |
| npm | bundled with Node 24.22.3 | npm **workspaces**; no pnpm/yarn |
| PostgreSQL | **18.7** | Docker image `postgres:18.7-alpine` |
| Mailpit (dev SMTP + inbox UI) | **1.34.0** | Docker image `axllent/mailpit:v1.34.0`; SMTP `localhost:1025`, UI/API `http://localhost:8025` |
| Google Chrome | ≥ 120 desktop | dev/test on current stable; Playwright's bundled Chromium for E2E |

### 2.2 Shared tooling (root `devDependencies`)
| Package | Version |
|---|---|
| typescript | 6.0.3 |
| eslint | 10.15.0 |
| @eslint/js | 10.0.1 |
| typescript-eslint | 8.74.0 |
| prettier | 3.10.1 |
| vitest | 5.1.2 |
| @vitest/coverage-v8 | 5.1.2 |
| @types/node | 24.19.4 |
| concurrently | 10.0.7 |
| tsx | 4.23.15 |

> TypeScript 7.x exists but `typescript-eslint` 8.74.0 supports `<6.1.0`; therefore TS **6.0.3** is locked.

### 2.3 `packages/shared` & `packages/crypto`
| Package | Version | Used by |
|---|---|---|
| zod | 4.6.7 | shared (DTO + message schemas) |
| hash-wasm | 4.13.0 | crypto (Argon2id) |

`@securevault/crypto` otherwise uses only the Web Crypto API (`globalThis.crypto`), available in Chrome and Node 24.

### 2.4 `apps/extension`
| Package | Version |
|---|---|
| wxt | 0.21.5 |
| @wxt-dev/module-react | 1.2.2 |
| vite | 8.3.8 |
| react / react-dom | 19.3.1 / 19.3.1 |
| @types/react / @types/react-dom | 19.3.2 / 19.3.0 |
| react-router | 7.18.7 (data router: `createHashRouter`, `RouterProvider`) |
| tailwindcss / @tailwindcss/vite | 4.3.5 / 4.3.5 |
| lucide-react | 1.80.0 |
| tldts | 7.5.6 |
| jsdom | 31.0.1 (test) |
| @testing-library/react | 16.3.3 (test) |
| @testing-library/dom | 10.4.2 (test) |
| @testing-library/user-event | 14.6.13 (test) |
| @testing-library/jest-dom | 8.0.0 (test) |
| @playwright/test | 1.65.1 (E2E) |

Not used (decided): no state library (React context + background is the store), no CSS-in-JS, no UI kit, no `webextension-polyfill` (WXT provides `browser` from `wxt/browser`), no React Router v8.

### 2.5 `apps/api`
| Package | Version |
|---|---|
| express | 5.3.0 |
| @types/express | 5.0.6 |
| pg | 8.23.1 |
| @types/pg | 8.23.1 |
| node-pg-migrate | 9.0.0 |
| bcryptjs | 3.0.3 (bundled types) |
| nodemailer | 10.6.1 |
| @types/nodemailer | 8.0.2 |
| helmet | 8.3.0 |
| cors | 2.8.6 |
| @types/cors | 2.8.19 |
| express-rate-limit | 8.7.5 |
| pino | 10.4.0 |
| pino-http | 11.0.0 |
| supertest | 7.3.2 (test) |
| @types/supertest | 7.2.1 (test) |

Not used (decided): no ORM, no dotenv (Node/tsx `--env-file`), no JWT library (opaque tokens), no Redis.

### 2.6 Data assets
| Asset | Pin | License |
|---|---|---|
| Open Cookie Database CSV | `jkwakman/Open-Cookie-Database` commit `7786335566460016f07a50705a92fc781c976f6f` (2026-11-06), file `open-cookie-database.csv` (2,288 rows) | Apache-2.0 — keep `LICENSE` + attribution in `apps/extension/data/open-cookie-database/` |
| Public Suffix List | bundled inside `tldts` 7.5.6 | MPL-2.0 (via tldts) |

### 2.7 Language & module rules
- TypeScript everywhere, `"type": "module"` in every package, ESM only.
- `tsconfig.base.json`: `strict: true`, `noUncheckedIndexedAccess: true`, `noImplicitOverride: true`, `useUnknownInCatchVariables: true`, `verbatimModuleSyntax: true`, `target: "ES2023"`, `lib: ["ES2023", "DOM", "DOM.Iterable"]` (API: no DOM), `skipLibCheck: true`.
- Extension & packages: `moduleResolution: "Bundler"`; API: `module`/`moduleResolution: "NodeNext"`.
- Workspace packages are consumed **as TypeScript source** (`"exports": { ".": "./src/index.ts" }`): the extension bundles them with Vite; the API runs with `tsx` (dev: `tsx watch`, prod: `tsx src/server.ts`). `tsc --noEmit` is used only for type-checking.

---

## 3. Repository structure

```
/                                   # npm workspaces root
├── CLAUDE.md                       # agent rules (read first)
├── .cursorrules                    # same rules for Cursor
├── .nvmrc                          # 24.22.3
├── package.json                    # workspaces + root scripts (§3.1)
├── package-lock.json
├── tsconfig.base.json
├── eslint.config.js                # flat config, typescript-eslint strictTypeChecked
├── .prettierrc.json                # { "singleQuote": true, "semi": true, "printWidth": 100 }
├── docker-compose.yml              # postgres:18.7-alpine, axllent/mailpit:v1.34.0
├── docker/postgres/init.sql        # roles + databases (§5 of 05_Schema)
├── docs/                           # 01–06 spec documents
├── postman/SecureVault.postman_collection.json
├── packages/
│   ├── shared/                     # @securevault/shared — zero runtime deps except zod
│   │   └── src/
│   │       ├── index.ts
│   │       ├── constants.ts        # limits, timeouts, storage keys, AAD prefixes
│   │       ├── errors.ts           # ErrorCode union + AppError
│   │       ├── api.ts              # zod schemas + types for every REST request/response
│   │       ├── messages.ts         # zod schemas + types for every runtime message
│   │       └── cookies.ts          # CookieMeta, SiteRecord, CookieReport types
│   └── crypto/                     # @securevault/crypto — pure functions, no chrome.* / DOM
│       ├── src/
│       │   ├── index.ts
│       │   ├── encoding.ts         # base64, base64url, utf8, Crockford base32
│       │   ├── random.ts           # randomBytes, randomUUID
│       │   ├── kdf.ts              # deriveKek (argon2id | pbkdf2-sha256)
│       │   ├── aead.ts             # encryptField / decryptField (AES-256-GCM + AAD)
│       │   ├── keys.ts             # generateDek, wrapDek, unwrapDek, importDek
│       │   ├── recovery.ts         # createRecoveryKey, parseRecoveryKey, deriveRecoveryKek
│       │   ├── generator.ts        # generatePassword (rejection sampling)
│       │   └── strength.ts         # estimateStrength (§9.6)
│       └── test/
├── apps/
│   ├── api/                        # @securevault/api
│   │   ├── migrations/             # node-pg-migrate SQL files: 0001_init.sql, …
│   │   ├── scripts/migrate.ts      # programmatic node-pg-migrate runner
│   │   ├── src/
│   │   │   ├── server.ts           # listen()
│   │   │   ├── app.ts              # createApp(deps) – express app factory (testable)
│   │   │   ├── config.ts           # env parsing with zod; fail fast
│   │   │   ├── logger.ts           # pino with redaction
│   │   │   ├── db/
│   │   │   │   ├── pool.ts         # pg Pool (app role)
│   │   │   │   └── tx.ts           # withTx(), withUserTx(userId, fn) – sets app.user_id
│   │   │   ├── middleware/         # requireAuth, validate(schema), errorHandler, rateLimits, requestId
│   │   │   ├── lib/                # tokens.ts, codes.ts, passwords.ts, time.ts
│   │   │   ├── email/              # mailer.ts, templates.ts
│   │   │   └── modules/
│   │   │       ├── auth/           # routes.ts, service.ts, repo.ts
│   │   │       ├── account/        # GET/DELETE /me
│   │   │       ├── vault-keys/     # keys + recovery endpoints
│   │   │       └── vault-items/
│   │   └── test/                   # *.test.ts (supertest + real Postgres test DB)
│   └── extension/                  # @securevault/extension (WXT)
│       ├── wxt.config.ts
│       ├── public/icon/            # 16/32/48/128 png
│       ├── data/open-cookie-database/ # pinned CSV + LICENSE + NOTICE.md
│       ├── scripts/build-cookie-db.ts # CSV → src/background/cookie-tracker/cookie-db.generated.json
│       ├── entrypoints/
│       │   ├── background.ts       # defineBackground → src/background/index.ts
│       │   ├── content.ts          # defineContentScript → src/content/index.ts
│       │   ├── popup/              # index.html, main.tsx
│       │   └── dashboard/          # index.html, main.tsx  (unlisted page → /dashboard.html)
│       ├── src/
│       │   ├── background/
│       │   │   ├── index.ts        # wires listeners, alarms, router
│       │   │   ├── router.ts       # message dispatch + sender checks
│       │   │   ├── session-state.ts
│       │   │   ├── auth-service.ts
│       │   │   ├── vault-session.ts   # unlock/lock/idle, DEK lifecycle
│       │   │   ├── vault-service.ts   # CRUD, cache, index
│       │   │   ├── recovery-service.ts
│       │   │   ├── autofill-service.ts
│       │   │   ├── capture-service.ts
│       │   │   ├── api-client.ts
│       │   │   ├── settings-store.ts
│       │   │   └── cookie-tracker/    # visit-recorder.ts, cookie-reader.ts, classifier.ts,
│       │   │                          # history-store.ts, site.ts, cookie-db.generated.json
│       │   ├── content/
│       │   │   ├── index.ts
│       │   │   ├── form-detector.ts
│       │   │   ├── filler.ts
│       │   │   ├── capture.ts
│       │   │   └── ui/             # save-banner.ts, chooser.ts, locked-hint.ts, content.css
│       │   ├── popup/              # App.tsx, screens/, components/
│       │   ├── dashboard/          # router.tsx, guard.tsx, layouts/, screens/ (D1–D18)
│       │   ├── ui/
│       │   │   ├── components/     # Button, Input, PasswordInput, CodeInput, Badge, …
│       │   │   ├── theme/          # tokens.css, tailwind.css, theme.ts
│       │   │   └── hooks/          # useSession, useMessage, useToast
│       │   └── lib/
│       │       ├── messaging.ts    # typed send<T>() wrapper used by popup/dashboard/content
│       │       └── format.ts       # dates, relative time, hostnames
│       ├── test/                   # vitest (jsdom) unit tests + fixtures/*.html
│       └── e2e/                    # Playwright specs + fixture login server
└── (no other top-level folders)
```

### 3.1 Root scripts (exact names)
| Script | Command (summary) |
|---|---|
| `db:up` / `db:down` | `docker compose up -d` / `docker compose down` |
| `db:migrate` | `npm -w @securevault/api run migrate -- up` |
| `db:reset` | drop + recreate dev DB, migrate (dev only) |
| `dev:api` | `npm -w @securevault/api run dev` (`tsx watch --env-file=.env src/server.ts`) |
| `dev:ext` | `npm -w @securevault/extension run dev` (WXT dev, opens Chrome with extension) |
| `dev` | `concurrently` dev:api + dev:ext |
| `build:ext` | `wxt build` → `apps/extension/.output/chrome-mv3/` |
| `cookie-db` | `npm -w @securevault/extension run cookie-db` |
| `typecheck` | `tsc --noEmit -p` each workspace |
| `lint` / `format` | `eslint .` / `prettier --write .` |
| `test` | `vitest run` (all workspaces; API tests need `db:up`) |
| `test:coverage` | `vitest run --coverage` |
| `test:e2e` | `npm -w @securevault/extension run e2e` (Playwright) |

Every step in `06_Plan.md` must end with `npm run typecheck && npm run lint && npm test` green (unless the step says otherwise).

---

## 4. Environment & configuration

### 4.1 API (`apps/api/.env`, template in `apps/api/.env.example`)
| Var | Example | Rule |
|---|---|---|
| `NODE_ENV` | `development` | `development` \| `test` \| `production` |
| `PORT` | `8080` | |
| `DATABASE_URL` | `postgres://securevault_app:devpass@localhost:5432/securevault` | **app role** (RLS enforced) |
| `DATABASE_MIGRATION_URL` | `postgres://securevault_owner:devpass@localhost:5432/securevault` | owner role, migrations only |
| `TEST_DATABASE_URL` / `TEST_DATABASE_MIGRATION_URL` | `…/securevault_test` | used by tests |
| `SMTP_HOST` / `SMTP_PORT` | `localhost` / `1025` | |
| `SMTP_USER` / `SMTP_PASS` | empty in dev | |
| `SMTP_FROM` | `SecureVault <no-reply@securevault.local>` | |
| `CODE_PEPPER` | 64 hex chars | HMAC key for email codes; ≥ 32 bytes |
| `CORS_ALLOWED_ORIGINS` | empty | comma list; empty = no CORS headers (extension SW calls are not subject to CORS because the API host is in `host_permissions`) |
| `TRUST_PROXY` | `false` | `true` only behind a TLS reverse proxy |
| `LOG_LEVEL` | `info` | |

`config.ts` parses with zod at startup and exits with a clear error if invalid. In `production`, refuse to start unless `TRUST_PROXY=true` or the server is behind TLS (documented requirement: HTTPS only).

### 4.2 Extension (`apps/extension/.env`)
| Var | Example | Rule |
|---|---|---|
| `WXT_API_BASE_URL` | `http://localhost:8080/api/v1` | build fails (in `wxt.config.ts`) unless protocol is `https:` or host is `localhost`/`127.0.0.1` |

---

## 5. Chrome extension specification

### 5.1 Manifest (generated by WXT from `wxt.config.ts`)
```ts
manifest: {
  name: 'SecureVault',
  description: 'Password manager with client-side encryption and a cookie privacy tracker.',
  minimum_chrome_version: '120',
  permissions: ['storage', 'cookies', 'tabs', 'webNavigation', 'webRequest', 'alarms'],
  host_permissions: ['<all_urls>'],
  action: { default_title: 'SecureVault', default_popup: 'popup.html' },
  options_ui: { page: 'dashboard.html#/settings', open_in_tab: true },
  content_security_policy: {
    extension_pages: "script-src 'self' 'wasm-unsafe-eval'; object-src 'self';",
  },
  incognito: 'not_allowed',
}
```
Content script (`entrypoints/content.ts`): `matches: ['http://*/*', 'https://*/*']`, `runAt: 'document_idle'`, `allFrames: false`, `world: 'ISOLATED'`.
No `web_accessible_resources`, no `externally_connectable`, no `scripting` permission, no `declarativeNetRequest`.

### 5.2 Permission justifications (shown in D18 → Permissions)
| Permission | Why |
|---|---|
| `storage` | Settings, sign-in token, encrypted vault cache (session-only), local cookie history. |
| `cookies` | Read cookie *metadata* for the sites you visit (values are never read into storage). |
| `tabs` | Know which site is open in the active tab and which tab a login form belongs to. |
| `webNavigation` | Detect when a page finishes loading to record the visit. |
| `webRequest` | See which other domains a page contacts (hostnames only; nothing is blocked or modified). |
| `alarms` | Auto-lock timer and daily history cleanup. |
| Access to all sites | Fill passwords on any site you save and read cookies for any site you visit — the same access every password manager extension needs. |

### 5.3 Storage map
`chrome.storage.session` and `chrome.storage.local` access levels are set to `TRUSTED_CONTEXTS` at startup (content scripts can read neither; D-23).

| Area | Key | Shape | Notes |
|---|---|---|---|
| local | `sv.auth.v1` | `{ token, expiresAt, userId, email, hasVault }` | removed on logout/401 |
| local | `sv.settings.v1` | `{ theme:'system'\|'light'\|'dark', idleTimeoutMinutes: 5\|15\|30\|60\|0, trackingPaused: boolean }` | defaults `system`, `30`, `false`; `0` = only on browser close |
| local | `sv.history.v1` | `Record<site, SiteRecord>` | ≤ 500 sites, 30-day retention |
| local | `sv.recoveryConfirmed.v1` | `Record<userId, boolean>` | D8 checkbox state |
| session | `sv.vault.v1` | `{ userId, dekB64, unlockedAt, lastActivityAt }` | present ⇔ unlocked |
| session | `sv.vaultCache.v1` | `{ items: VaultItemDTO[], index: {id, origin, username}[], fetchedAt }` | ciphertext + decrypted origin/username only |
| session | `sv.tabs.v1` | `Record<tabId, { site, origin, hosts: string[], committedAt, documentId?, early?: { documentId, hosts } }>` | cookie tracker scratch (`early`: hosts of a document whose commit hasn't arrived yet, D-24) |
| session | `sv.capture.v1` | `Record<tabId, PendingCapture>` (`+ formKind, targetId, verified`, D-27) | ≤ 120 s (unverified ≤ 15 s); contains plaintext password in session memory only |
| session | `sv.lock.v1` | `{ reason: 'idle'\|'manual'\|'signed_out'\|null }` | last lock/sign-out reason, so `SessionState.lockReason` survives a service-worker restart; `null` = locked since sign-in; **absent** while signed in and locked ⇒ `browser_restart` |
| page `localStorage` | `sv.theme` | `'light'\|'dark'` | pre-paint theme cache only |

Never use `chrome.storage.sync`.

### 5.4 Service-worker lifecycle rules
- All state needed after a restart lives in `storage.session`/`storage.local`; module-level variables are caches only.
- On wake: if `sv.vault.v1` exists → re-import DEK as **non-extractable** `CryptoKey` lazily on first use.
- Register all listeners synchronously at top level of `background.ts`.
- Idle lock: alarm `sv-idle` every 1 min; lock when `now - lastActivityAt > idleTimeoutMinutes` (skip when 0).
- History prune: alarm `sv-history-prune` every 24 h (also run on startup).

---

## 6. Component responsibilities (extension)

| Module | Owns | Must not |
|---|---|---|
| `router.ts` | zod-validate every message, check sender class, dispatch, map errors to `{ok:false,error}` | contain business logic |
| `vault-session.ts` | setup/unlock/lock/idle, DEK in session storage, `withDek(fn)` helper, broadcast `session.changed` | call UI |
| `vault-service.ts` | fetch/cache items, encrypt/decrypt fields, build origin index, CRUD | expose passwords except via `getItem(reveal)` / autofill |
| `autofill-service.ts` | match **sender origin** against index, return usernames, decrypt one password on `fill` | trust any origin from payload |
| `capture-service.ts` | pending save/update prompts per tab, decision handling | store captures while locked |
| `cookie-tracker/*` | visit recording, cookie snapshot, classification, history CRUD/prune | read `cookie.value` beyond the mapper; talk to API |
| `api-client.ts` | fetch wrapper: base URL, Bearer token, 10 s timeout, JSON, error mapping (`NETWORK_ERROR`, `UNAUTHORIZED`→logout) | log bodies |
| content `form-detector.ts` | find login forms/fields (§10) | message background |
| content `index.ts` | orchestrate detection → query → fill / chooser / hint; capture; banner | keep passwords after filling |

---

## 7. Runtime message protocol

Defined in `packages/shared/src/messages.ts` as a zod discriminated union on `type`. Envelope:

```ts
type Request  = { type: MessageType; payload?: unknown };
type Response<T> = { ok: true; data: T } | { ok: false; error: { code: ErrorCode; message: string; details?: unknown } };
```

**Sender classes** (checked in `router.ts` using `sender.id === browser.runtime.id`):
- **PAGE** — `sender.url` starts with `browser.runtime.getURL('/')` (popup, dashboard).
- **CONTENT** — `sender.tab` defined, `sender.frameId === 0`, `sender.url` is `http(s)`. The page origin is **always** computed from `sender.origin ?? new URL(sender.url).origin` — never from payload.

| Type | Sender | Payload | Data |
|---|---|---|---|
| `session.getState` | PAGE | — | `SessionState` |
| `auth.register` | PAGE | `{email, password}` | `{}` |
| `auth.verifyEmail` | PAGE | `{email, code}` | `SessionState` |
| `auth.resendCode` | PAGE | `{email, purpose:'verify_email'\|'reset_password'}` | `{}` |
| `auth.login` | PAGE | `{email, password}` | `SessionState` |
| `auth.logout` | PAGE | — | `{}` |
| `auth.requestPasswordReset` | PAGE | `{email}` | `{}` |
| `auth.resetPassword` | PAGE | `{email, code, newPassword}` | `{}` |
| `auth.deleteAccount` | PAGE | `{password}` | `{}` |
| `vault.setup` | PAGE | `{masterPassword}` | `{recoveryKey}` |
| `vault.unlock` | PAGE | `{masterPassword}` | `SessionState` |
| `vault.lock` | PAGE | — | `SessionState` |
| `vault.changeMasterPassword` | PAGE | `{currentMasterPassword, newMasterPassword}` | `{}` |
| `vault.list` | PAGE | — | `{items: VaultItemSummary[]}` (`id, url, origin, host, username, createdAt, updatedAt, decryptError?`) |
| `vault.getItem` | PAGE | `{id, reveal: boolean}` | `VaultItemSummary & {password?: string}` |
| `vault.getEncrypted` | PAGE | `{id}` | `VaultItemDTO` (Base64 as stored) |
| `vault.create` | PAGE | `{url, username, password, force?: boolean}` | `VaultItemSummary` |
| `vault.update` | PAGE | `{id, url, username, password}` | `VaultItemSummary` |
| `vault.delete` | PAGE | `{id}` | `{}` |
| `recovery.start` | PAGE | — | `{}` |
| `recovery.complete` | PAGE | `{code, recoveryKey, newMasterPassword}` | `SessionState` |
| `recovery.regenerate` | PAGE | — | `{recoveryKey}` |
| `recovery.status` | PAGE | — | `{createdAt: string, confirmed: boolean}` (D-18) |
| `recovery.confirm` | PAGE | — | `{}` — sets `sv.recoveryConfirmed.v1[userId] = true` (D-18) |
| `settings.get` | PAGE | — | `Settings` |
| `settings.update` | PAGE | `Partial<Settings>` | `Settings` |
| `cookies.getForActiveTab` | PAGE | — | `CookieReport \| {restricted: true, reason}` |
| `history.list` | PAGE | `{query?: string}` | `{sites: SiteSummary[]}` |
| `history.get` | PAGE | `{site}` | `SiteRecord` |
| `history.clear` | PAGE | — | `{}` |
| `tracking.setPaused` | PAGE | `{paused}` | `Settings` |
| `ui.openDashboard` | PAGE, CONTENT | `{route?: string}` (CONTENT: only `'/unlock'`) | `{}` |
| `autofill.query` | CONTENT | — | `{state:'locked'\|'none'\|'single'\|'multiple', accounts: {id, username}[]}` |
| `autofill.fill` | CONTENT | `{itemId}` | `{username, password}` — only if item origin === sender origin |
| `capture.submitted` | CONTENT | `{username, password, formKind:'login'\|'signup'\|'change', currentPassword?}` (D-27; `currentPassword` only identifies the account, never stored) | `{prompt:'save'\|'update'\|'none'\|'locked'}` — the prompt is pending **unverified** |
| `capture.getPending` | CONTENT | — | `PendingPrompt \| null` (`{kind, host, url, username, formKind, verified}` — no password) |
| `capture.outcome` | CONTENT | `{outcome:'success'\|'failure'\|'unknown'}` | `PendingPrompt \| null` — success → verified prompt; otherwise the capture is dropped (D-27) |
| `capture.reveal` | CONTENT | — | `{password}` — only for a verified capture of the sender's tab **and** origin (banner [Show], D-27) |
| `capture.decision` | CONTENT | `{action:'save'\|'update'\|'dismiss'}` | `{}` |
| `session.changed` | background → pages (broadcast) | `SessionState` | — |

Rate limit inside router: `autofill.fill`, `capture.submitted`, `capture.outcome`, `capture.reveal` max 10/min per tab each.

---

## 8. REST API

Base path `/api/v1`. JSON only (`Content-Type: application/json`), `express.json({ limit: '64kb' })`. Auth: `Authorization: Bearer <token>` (opaque, base64url). Times are ISO-8601 UTC strings. Binary values are **standard Base64 with padding**.

### 8.1 Shared DTOs (`packages/shared/src/api.ts`)
```ts
EncField      = { iv: Base64 /* 12 bytes */, ct: Base64 /* ciphertext‖16-byte tag */ }
KdfParams     = { algorithm: 'argon2id', memoryKiB: 65536, iterations: 3, parallelism: 1 }
              | { algorithm: 'pbkdf2-sha256', iterations: 600000 }
VaultKeysDTO  = { kdf: KdfParams, kdfSalt: Base64 /*16B*/, wrappedDek: EncField, keyVersion: number, recoveryCreatedAt: string }
VaultItemDTO  = { id: UUID, url: EncField, username: EncField, password: EncField, version: number, createdAt: string, updatedAt: string }
UserDTO       = { id: UUID, email: string, hasVault: boolean, createdAt: string }
```

### 8.2 Endpoints
| Method & path | Auth | Body | Success | Errors |
|---|---|---|---|---|
| `GET /health` | – | – | `200 {status:'ok'}` | |
| `POST /auth/register` | – | `{email, password}` | `202 {}` (same response if email exists) | `VALIDATION_ERROR`, `RATE_LIMITED` |
| `POST /auth/verify-email` | – | `{email, code}` | `200 {token, expiresAt, user}` | `CODE_INVALID`, `CODE_EXPIRED`, `CODE_ATTEMPTS_EXCEEDED` |
| `POST /auth/resend-code` | – | `{email, purpose}` | `202 {}` | `RATE_LIMITED` (60 s cooldown) |
| `POST /auth/login` | – | `{email, password}` | `200 {token, expiresAt, user}` | `INVALID_CREDENTIALS`, `EMAIL_NOT_VERIFIED` (403, also re-sends code), `ACCOUNT_LOCKED` (423, `details.retryAfterSeconds`) |
| `POST /auth/logout` | ✓ | – | `204` | |
| `POST /auth/password-reset/request` | – | `{email}` | `202 {}` | `RATE_LIMITED` |
| `POST /auth/password-reset/confirm` | – | `{email, code, newPassword}` | `204` (revokes all sessions) | `CODE_*` |
| `GET /me` | ✓ | – | `200 UserDTO` | |
| `DELETE /me` | ✓ | `{password}` | `204` (cascade delete) | `INVALID_CREDENTIALS` |
| `GET /vault/keys` | ✓ | – | `200 VaultKeysDTO` | `VAULT_NOT_FOUND` (404) |
| `POST /vault/keys` | ✓ | `{kdf, kdfSalt, wrappedDek, recoverySalt, recoveryWrappedDek}` | `201 VaultKeysDTO` | `VAULT_EXISTS` (409) |
| `PUT /vault/keys/master` | ✓ | `{kdf, kdfSalt, wrappedDek, keyVersion}` | `200 VaultKeysDTO` (keyVersion+1) | `VERSION_CONFLICT` |
| `PUT /vault/keys/recovery` | ✓ | `{recoverySalt, recoveryWrappedDek}` | `200 VaultKeysDTO` | |
| `POST /vault/recovery/request` | ✓ | – | `202 {}` (emails code, purpose `recover_vault`) | `RATE_LIMITED` |
| `POST /vault/recovery/verify` | ✓ | `{code}` | `200 {grant, recoverySalt, recoveryWrappedDek}` (grant valid 10 min) | `CODE_*` |
| `POST /vault/recovery/complete` | ✓ | `{grant, kdf, kdfSalt, wrappedDek}` | `200 VaultKeysDTO` | `RECOVERY_GRANT_EXPIRED` (410) |
| `GET /vault/items` | ✓ | – | `200 {items: VaultItemDTO[]}` | |
| `POST /vault/items` | ✓ | `{id, url, username, password}` | `201 VaultItemDTO` | `ITEM_LIMIT_REACHED` (5,000), `CONFLICT` (id exists) |
| `PUT /vault/items/:id` | ✓ | `{url, username, password, version}` | `200 VaultItemDTO` (version+1) | `ITEM_NOT_FOUND`, `VERSION_CONFLICT` (409) |
| `DELETE /vault/items/:id` | ✓ | – | `204` | `ITEM_NOT_FOUND` |

Validation limits (zod, shared): email ≤ 254 chars, lower-cased & trimmed; account password 8–64 chars **and** ≤ 72 UTF-8 bytes (bcrypt limit); code `^\d{6}$`; IV exactly 12 bytes; ciphertext `url` 16–8,208 bytes, `username`/`password` 16–1,040 bytes (mirrors DB CHECKs in `05_Schema.md`); salts exactly 16 bytes; wrapped DEK ct exactly 48 bytes; plaintext before encryption: URL ≤ 2,048 chars, username ≤ 256, password ≤ 256.

### 8.3 Error format & codes
```json
{ "error": { "code": "VALIDATION_ERROR", "message": "Human readable", "details": { "fieldErrors": { "email": ["Invalid email"] } } } }
```
`VALIDATION_ERROR` details: `fieldErrors` (field → messages, always present) plus optional `formErrors` (string[]) for problems not tied to one field — unknown keys, missing/non-object body. Messages never echo submitted values.
`ErrorCode` (shared union): `VALIDATION_ERROR` 400 · `UNAUTHORIZED` 401 · `FORBIDDEN` 403 · `EMAIL_NOT_VERIFIED` 403 · `NOT_FOUND` 404 · `VAULT_NOT_FOUND` 404 · `ITEM_NOT_FOUND` 404 · `CONFLICT` 409 · `VAULT_EXISTS` 409 · `VERSION_CONFLICT` 409 · `RECOVERY_GRANT_EXPIRED` 410 · `ACCOUNT_LOCKED` 423 · `INVALID_CREDENTIALS` 401 · `CODE_INVALID` 400 · `CODE_EXPIRED` 400 · `CODE_ATTEMPTS_EXCEEDED` 429 · `RATE_LIMITED` 429 · `ITEM_LIMIT_REACHED` 409 · `INTERNAL_ERROR` 500.
Extension-only codes: `NETWORK_ERROR`, `WRONG_MASTER_PASSWORD`, `WRONG_RECOVERY_KEY`, `RECOVERY_KEY_TYPO`, `VAULT_LOCKED`, `DECRYPT_FAILED`, `ORIGIN_MISMATCH`, `DUPLICATE_ITEM`, `RESTRICTED_PAGE`.
Never return stack traces; 500s log the error with request id and return `INTERNAL_ERROR`.

### 8.4 Server-side auth rules
- **Account passwords:** bcryptjs, cost **12**. Login with unknown email still runs `bcrypt.compare` against a fixed dummy hash (timing).
- **Lockout:** 10 consecutive failures → `locked_until = now + 15 min`; reset counter on success.
- **Session tokens:** 32 random bytes → base64url (43 chars) to client; DB stores `SHA-256(token)` (bytea). Lifetime 30 days fixed from creation; `last_used_at` updated at most every 10 min. Logout revokes; password reset & account deletion revoke all.
- **Email codes:** 6 digits via `crypto.randomInt(0, 1_000_000)` zero-padded; stored as `HMAC-SHA256(CODE_PEPPER, purpose + ':' + userId + ':' + code)` hex; expiry 10 min; max 5 attempts; issuing a new code consumes older unconsumed codes of the same purpose; resend cooldown 60 s per (user, purpose).
- **Recovery grant:** 32 random bytes base64url, stored as SHA-256 hash, 10 min, single use.
- **Rate limits (express-rate-limit, in-memory store):** global 300 req/min/IP; `POST /auth/*` and `/vault/recovery/*` 20 req/15 min/IP; plus per-email throttling via the code cooldown.
- **Headers:** `helmet()` defaults; `x-powered-by` disabled; `Cache-Control: no-store` on all `/api/v1` responses.
- **Logging (pino-http):** log method, route pattern, status, duration, request id. **Redact** `req.headers.authorization`, `req.headers.cookie`, and never log request/response bodies.

---

## 9. Cryptography specification (`packages/crypto`)

All randomness from `crypto.getRandomValues`. All AES keys are `AES-GCM` 256-bit. Text is UTF-8. Do **not** deviate.

### 9.1 Key hierarchy
```
Master Password ──Argon2id(salt=kdfSalt 16B; m=65536 KiB, t=3, p=1; out 32B)──► KEK (AES-GCM key, non-extractable)
DEK (32 random bytes) ──AES-GCM(KEK, iv 12B, AAD "securevault:dek:v1:{userId}")──► wrappedDek (48B ct)
RecoverySecret (16 random bytes) ──HKDF-SHA256(salt=recoverySalt 16B, info "securevault:recovery-kek:v1", 32B)──► RecoveryKEK
DEK ──AES-GCM(RecoveryKEK, iv 12B, AAD "securevault:dek-recovery:v1:{userId}")──► recoveryWrappedDek
field plaintext ──AES-GCM(DEK, fresh iv 12B, AAD "securevault:item:v1:{itemId}:{field}")──► EncField   field ∈ {url, username, password}
```
- Fallback KDF `pbkdf2-sha256` with 600,000 iterations is selected **only** if Argon2id throws during `vault.setup` (e.g. WASM blocked). The chosen params are stored and honored on every unlock.
- Wrong Master Password / Recovery Key is detected by AES-GCM tag failure on unwrap (no separate verifier stored).
- `itemId` is a client-generated UUID v4 (`crypto.randomUUID()`), sent to the API on create.

### 9.2 Public API (exact signatures)
```ts
generateDek(): Uint8Array                                        // 32 bytes
deriveKek(password: string, salt: Uint8Array, kdf: KdfParams): Promise<CryptoKey>
wrapDek(dek: Uint8Array, kek: CryptoKey, aad: string): Promise<EncFieldBytes>
unwrapDek(w: EncFieldBytes, kek: CryptoKey, aad: string): Promise<Uint8Array>   // throws CryptoError('DECRYPT_FAILED')
importDek(dek: Uint8Array): Promise<CryptoKey>                   // non-extractable, ['encrypt','decrypt']
encryptField(dekKey: CryptoKey, plaintext: string, aad: string): Promise<EncFieldBytes>
decryptField(dekKey: CryptoKey, f: EncFieldBytes, aad: string): Promise<string>
itemAad(itemId: string, field: 'url'|'username'|'password'): string
createRecoveryKey(): { secret: Uint8Array; display: string }     // display = formatted key
parseRecoveryKey(input: string): Uint8Array                      // throws CryptoError('RECOVERY_KEY_TYPO')
deriveRecoveryKek(secret: Uint8Array, salt: Uint8Array): Promise<CryptoKey>
generatePassword(opts: { length: number; upper: boolean; lower: boolean; digits: boolean; symbols: boolean }): string
estimateStrength(pw: string): { score: 0|1|2|3; label: 'Weak'|'Fair'|'Good'|'Strong' }
toBase64 / fromBase64 / toBase64Url / fromBase64Url / utf8Encode / utf8Decode
```
`EncFieldBytes = { iv: Uint8Array; ct: Uint8Array }`; conversion to/from `EncField` (Base64) happens in `vault-service.ts`.

### 9.3 Recovery Key format
- `payload = secret (16 B) ‖ SHA-256(secret)[0..4) (4 B checksum)` = 20 bytes.
- Encode with **Crockford Base32** (alphabet `0123456789ABCDEFGHJKMNPQRSTVWXYZ`) → 32 chars → 8 groups of 4 joined by `-`.
- Parsing: uppercase, strip spaces/dashes, map `O→0`, `I→1`, `L→1`; length must be 32; verify checksum → else `RECOVERY_KEY_TYPO`.

### 9.4 Memory hygiene (best effort)
- After deriving keys, overwrite temporary `Uint8Array`s (`.fill(0)`) — DEK raw bytes are kept only as Base64 in `storage.session`.
- Never put secrets in `console.*`, error messages, or `details`.
- Strings (Master Password) cannot be zeroed in JS; keep their lifetime to the handler call.

### 9.5 Password generator
Character sets: upper `ABCDEFGHJKLMNPQRSTUVWXYZ`, lower `abcdefghijkmnopqrstuvwxyz`, digits `23456789`, symbols `!@#$%^&*()-_=+[]{};:,.?` (ambiguous `0 O I l 1` excluded). Guarantee ≥ 1 char from each enabled set, fill the rest from the union, then Fisher–Yates shuffle. Index selection uses **rejection sampling** on random bytes (no modulo bias). Length 8–64.

### 9.6 Strength estimator (UI only, not security-critical)
Score from length L and number of character classes C present:
- `Weak` (0): L < 12 or C ≤ 1
- `Fair` (1): 12 ≤ L < 14 and C ≥ 2
- `Good` (2): (14 ≤ L < 18 and C ≥ 2) or (12 ≤ L < 14 and C = 4)
- `Strong` (3): L ≥ 18 and C ≥ 2, or L ≥ 14 and C = 4
Any password matching `/^(.)\1+$/` or in a 20-entry banned list (`password`, `123456…`, `qwerty…`, `securevault`, user's email local-part) is `Weak`.

---

## 10. Autofill & capture engine

### 10.1 Eligibility (content side)
- Page protocol `https:` or (`http:` and host ∈ {`localhost`, `127.0.0.1`}); top frame only (content script has `allFrames:false`).
- **Visible field:** connected, not `disabled`/`readOnly`, `type` not hidden, bounding rect width & height ≥ 4 px, computed `display≠none`, `visibility≠hidden`, `opacity≥0.1`, no ancestor with `aria-hidden="true"` or `hidden`.

### 10.2 Form classification
- **Login form:** exactly one visible `input[type=password]` whose `autocomplete` ≠ `new-password`, in a `<form>` or (if no form) in its closest ancestor containing a submit-like control.
- **Signup/change form:** ≥ 2 visible password fields or any `autocomplete="new-password"` → **no autofill**, capture still enabled (uses the last non-empty password field).
- **Identifier-first step:** no password field, but a visible input with `autocomplete~="username"` or (`type=email` / name|id matching `/user|email|login|identifier/i`) inside a form with a submit-like control → fill **username only** for a single match.
- **Username field selection:** among visible `text|email|tel` inputs before the password field (DOM order) in the same form/container: (1) `autocomplete` contains `username` or `email`; else (2) `name|id|placeholder|aria-label` matches `/user|email|login|account|phone|identifier/i`; else (3) the nearest preceding one.
- Re-scan on `MutationObserver` (childList, subtree, attributes `type|style|class|hidden`) debounced 300 ms; stop observing after 3 successful fills or 60 s with no forms.

### 10.3 Matching (background)
- Request origin = sender origin. Index entry origin = `new URL(decryptedUrl).origin`. **Equality only.**
- `single` / `multiple` → content shows the fill chip (and the chooser on field focus); `autofill.fill` is sent **only after the user clicks the chip or picks an account** (user-initiated, D-20); `locked` → hint; `none` → nothing.
- `autofill.fill` re-checks: vault unlocked, item exists, `item.origin === senderOrigin`, `sender.frameId === 0`; otherwise `ORIGIN_MISMATCH` (silent).

### 10.4 Filling
`HTMLInputElement.prototype` value setter via `Object.getOwnPropertyDescriptor(...).set.call(el, value)`, then dispatch `input` and `change` (`bubbles: true`). Skip a field whose current value is non-empty and differs from what we'd fill. Clear local variables holding the password after filling.

### 10.5 Capture
Triggers (deduplicated within 1 s): `submit` on a form containing a password field (capture phase); `click` on `button[type=submit]`, `input[type=submit]`, `button:not([type])` inside a form, or a button-like element whose text matches `/^(log ?in|sign ?in|sign ?up|register|create account|continue|next|submit)$/i` within the field's container; `keydown Enter` in a password field. A form failing HTML constraint validation is ignored. Read form kind — `change` (a current/old password field, ≥ 3 password fields, or a new-password form without a username field), `signup` (≥ 2 password fields or `new-password`), else `login` — username (per §10.2), the new password (last non-empty new-password field) and, on change forms, the current password; ignore if password empty. Background decides prompt (see `02_AppFlow.md` §6) and stores `PendingCapture {tabId, origin, url, username, password, kind, formKind, targetId, verified:false, createdAt}`.

**Verification (D-27).** A pending capture is offered only after `capture.outcome('success')` within 15 s of the submit (content gives up at 12 s with `unknown`); `failure`/`unknown`/timeout drop it. The content script decides from the page (`content/capture-verify.ts`), reading only visible message text, never field values: a *new* error message (error-styled element, `role=alert`, `aria-live=assertive`, `aria-invalid` field, error title/heading) → failure; a new success message ("account created", "password changed", "welcome", …) held 500 ms → success once the same-kind form is gone; while that form is still shown only a definite message ("account created", "password changed/updated", "registration complete", …) counts, and never for login (D-28); the same-kind form gone, held 1.5 s on the same page / 500 ms after a navigation → success; after a navigation the same-kind form shown again → failure. Verified pending lives to 120 s from the submit. On change forms the username is sent only from a field that is clearly a username (autocomplete `username`/`email`, `type=email`, or a user/email/login name hint), otherwise empty so the saved username is kept (D-28). Expired captures are also purged by the 1-minute idle alarm, and a capture written while the vault is locked is removed (D-28). `capture.decision` stores nothing unless verified; update uses `targetId` (no duplicates); deleted meanwhile → saved new.

---

## 11. Cookie tracker specification

### 11.1 Site & party
- `site(hostname) = tldts.getDomain(hostname, { allowPrivateDomains: true }) ?? hostname` (IPs/localhost → hostname).
- Cookie domain normalization: strip leading `.`, lower-case. `party = site(cookieDomain) === pageSite ? 'first' : 'third'`.

### 11.2 Recording algorithm
1. `webNavigation.onCommitted` (frameId 0, http/https, not paused) → `sv.tabs.v1[tabId] = { site, origin, hosts: early hosts of this documentId or [], committedAt, documentId }`.
2. `webRequest.onCompleted` (`urls: ['<all_urls>']`, no `extraInfoSpec`, tabId ≥ 0) → add `new URL(details.url).hostname` to `hosts` (dedupe; cap 200). A request from a top-level document (`documentId` set, no `parentDocumentId`) that isn't the committed one goes to `early` under its `documentId` instead (D-24): Chrome can dispatch it before that document's `onCommitted`.
3. `webNavigation.onCompleted` (frameId 0) → debounce 2 s per tab → snapshot:
   - `domains = { site } ∪ { site(h) for h in hosts }` (cap 50 third-party sites).
   - For each domain `d`: `cookies.getAll({ domain: d })` and `cookies.getAll({ domain: d, partitionKey: { topLevelSite: 'https://' + site } })` (wrap the second in try/catch).
   - Map each cookie **immediately** with `toCookieMeta(c, pageSite)` (drops `value`), dedupe by `name|domain|path|partitionKey`, cap 500.
   - Upsert `SiteRecord` (visitCount+1, lastVisitAt=now, firstVisitAt kept, cookies replaced, thirdPartySites replaced).
4. Popup live view (`cookies.getForActiveTab`) performs step 3 for the active tab without writing history if the tab is unknown or paused.
5. Restricted: non-http(s) URLs, `https://chromewebstore.google.com/*`, `https://chrome.google.com/webstore/*` → `{restricted:true, reason}`.

### 11.3 Types (`packages/shared/src/cookies.ts`)
```ts
type CookieCategory = 'essential' | 'functional' | 'analytics' | 'advertising' | 'unknown';
interface CookieMeta {
  name: string; domain: string; path: string;
  secure: boolean; httpOnly: boolean; sameSite: 'no_restriction' | 'lax' | 'strict' | 'unspecified';
  session: boolean; expiresAt: number | null;   // epoch seconds
  partitioned: boolean; party: 'first' | 'third';
  category: CookieCategory; provider: string | null; description: string | null; guessed: boolean;
}
interface SiteRecord {
  site: string; lastOrigin: string; firstVisitAt: number; lastVisitAt: number; visitCount: number;
  thirdPartySites: string[]; cookies: CookieMeta[];
  counts: { total: number; first: number; third: number; byCategory: Record<CookieCategory, number> };
}
type CookieReport = SiteRecord & { live: true };
```
A unit test asserts that no stored object anywhere in `sv.history.v1` has a `value` key.

### 11.4 Classification
1. Exact name match in generated DB (case-sensitive) → category/provider/description.
2. Wildcard rows (`Wildcard match = 1`): longest prefix match.
3. Heuristic (sets `guessed: true`): name matches `/^(sess|session|sid$|phpsessid|jsessionid|asp\.net_sessionid|connect\.sid|csrf|xsrf|_csrf|__host-|__secure-)/i` → `essential`, description "Likely keeps you signed in or protects forms."
4. Else `unknown`, provider null.
Category mapping from OCD: `Necessary`, `Security` → essential · `Functional`, `Personalization` → functional · `Analytics` → analytics · `Marketing` → advertising.

### 11.5 `scripts/build-cookie-db.ts`
Reads the pinned CSV from `data/open-cookie-database/open-cookie-database.csv` (committed; no network at build), outputs `{ exact: Record<name, [category, provider, description]>, wildcard: [prefix, category, provider, description][] }` sorted, ≤ 600 KB. Re-run only when the pinned commit changes.

### 11.6 History store
- Max 500 sites; on overflow evict smallest `lastVisitAt`.
- Prune `lastVisitAt < now − 30 days` on startup and daily.
- `history.clear` removes the key entirely.
- Writes are serialized through a single promise queue (avoid lost updates across concurrent tab events).

---

## 12. Security constraints (non-negotiable)

1. **No plaintext credentials leave the extension.** API payloads for items contain only `EncField`s + UUID + version.
2. **Master Password, DEK, KEK, Recovery Key/secret** never sent to the API, never logged, never stored in `storage.local`.
3. **DEK only in `chrome.storage.session`** (TRUSTED_CONTEXTS) and in non-extractable `CryptoKey`s.
4. **Content scripts never receive** the DEK, the item list, or any password except the single one returned by `autofill.fill` for an exact-origin match, and — after the user clicks [Show] in the save/update banner — the pending captured password, only for a verified capture, to the same tab and the origin it was typed on (`capture.reveal`, D-27).
5. **Origin always from `sender`**, never from message payload.
6. **No autofill** in iframes, on non-HTTPS pages (except localhost), on signup forms, or into invisible fields.
7. **Cookie values** are never stored, displayed, logged, or sent anywhere.
8. **Visit history** never leaves the device.
9. **All DB access** for vault tables goes through `withUserTx(userId, …)` with RLS (`05_Schema.md` §4). Auth tables accessed only from `modules/auth` and `modules/account` repos.
10. **Parameterized SQL only** (`$1…`); no string concatenation of user input.
11. **Validate every input** (API bodies, params; runtime messages) with zod; reject unknown keys (`.strict()`).
12. **HTTPS** for any non-localhost API base URL (enforced at build).
13. **No `eval`/`new Function`/remote code**; no CDN scripts; CSP as §5.1.
14. **Generic auth errors** (no user enumeration) on register, login, reset, resend.
15. **Secrets in env vars only**; `.env` files git-ignored; `.env.example` committed.
16. **Dependencies:** only those in §2; `npm audit --omit=dev` must show no high/critical before release.

---

## 13. Third-party services & APIs

| Service/API | Purpose | Notes |
|---|---|---|
| Chrome Extensions APIs (`storage`, `cookies`, `tabs`, `webNavigation`, `webRequest`, `alarms`, `runtime`, `action`) | extension runtime | via `browser` from `wxt/browser` |
| Web Crypto API | AES-GCM, HKDF, PBKDF2, SHA-256, CSPRNG | browser + Node 24 |
| hash-wasm | Argon2id | requires `'wasm-unsafe-eval'` |
| SMTP (Mailpit in dev; any SMTP provider in prod) | verification/reset/recovery codes | Nodemailer |
| Open Cookie Database (static data) | cookie purposes | bundled, offline |
| Public Suffix List (via tldts) | registrable domains | bundled, offline |

No other network calls from the extension (no favicons, no analytics, no fonts).

---

## 14. Testing strategy

| Layer | Tool | Scope | Location |
|---|---|---|---|
| Crypto unit | Vitest (node env) | round-trips, tamper/AAD-mismatch failures, PBKDF2 KAT (RFC 7914 §11: P="passwd", S="salt", c=1, dkLen=64), Argon2id regression vector, recovery key encode/parse/typos, generator distribution & constraints, strength rules | `packages/crypto/test` |
| Shared unit | Vitest | zod schemas accept/reject boundary cases | `packages/shared/test` |
| API integration | Vitest + supertest + real Postgres (`securevault_test`) | every endpoint happy/error path, rate limits, lockout, code expiry/attempts, RLS isolation (user A can't read/modify B even with crafted SQL via app role), plaintext canary | `apps/api/test` |
| Extension unit | Vitest (jsdom) + `wxt/testing` fake browser | form detector on fixture HTML, filler events, capture triggers, router sender checks, autofill origin rules, cookie mapper drops `value`, classifier, history store limits/prune, idle lock | `apps/extension/test` |
| Component | Vitest + Testing Library | key screens' states (loading/empty/error) | `apps/extension/test/ui` |
| E2E | Playwright (Chromium, `--load-extension`, persistent context) + local fixture site on `http://localhost:5174` + Mailpit API for codes | register→verify→setup→save via banner→autofill→lock→unlock→recover; cookie popup on fixture pages setting 1st/3rd-party cookies | `apps/extension/e2e` |
| API manual | Postman collection | all endpoints with environment variables | `postman/` |

Coverage gates: crypto ≥ 90 % lines, API ≥ 80 %, extension background ≥ 70 %.

> Note vs proposal: the proposal names Jest; this project uses **Vitest** (Jest-compatible API, native ESM/TypeScript with Vite). Report wording: "Vitest (Jest-compatible)".

---

## 15. Coding conventions

- Files `kebab-case.ts`; React components `PascalCase.tsx`; one component per file.
- Named exports only (no default exports, except where WXT entrypoints require `export default define…`).
- Relative imports inside packages use the **`.js` extension** (`import { x } from './errors.js'`), which TypeScript resolves to the `.ts` file; this works for both `Bundler` (extension) and `NodeNext` (API) resolution. Code that must run in the browser (`packages/*/src`) is type-checked without Node types; tests get Node types via their own `test/tsconfig.json`.
- Errors: throw `AppError(code, message, details?)` from `@securevault/shared`; API error middleware maps to HTTP; router maps to `{ok:false}`.
- No `any`; use `unknown` + zod. No non-null `!` except in tests.
- Async: always `await` or explicitly `void` promises (`@typescript-eslint/no-floating-promises` on).
- Date/time: store epoch ms in extension storage, `timestamptz` in DB, ISO strings over the wire.
- UI strings live next to screens; copy must match `02_AppFlow.md`.
- Comments explain *why*, not *what*. Security-relevant code gets a `// SECURITY:` comment pointing to the rule number in §12.

---

## 16. Decision log

| # | Date | Decision | Reason |
|---|---|---|---|
| D-01 | 2026-11-25 | TypeScript 6.0.3 (not 7.x) | typescript-eslint 8.74.0 supports < 6.1 |
| D-02 | 2026-11-25 | React Router 7.18.7 (not 8.x) | stable, well-known data-router API for hash routing in extension pages |
| D-03 | 2026-11-25 | WXT for MV3 build | handles MV3 entrypoints, content-script bundling, Shadow-DOM UI, dev reload |
| D-04 | 2026-11-25 | Vitest instead of Jest | native ESM/TS; Jest-compatible API |
| D-05 | 2026-11-25 | Opaque Bearer tokens (hashed in DB) instead of JWT | revocable, simpler, no key management |
| D-06 | 2026-11-25 | Account password max 72 UTF-8 bytes | bcrypt input limit |
| D-07 | 2026-11-25 | Unlock only in dashboard (no popup unlock) | smaller scope; one unlock per browser session |
| D-08 | 2026-11-25 | API runs via tsx (no compile step) | workspace TS sources; capstone deployment simplicity |
| D-09 | 2026-11-25 | `DESIGN.md` (Google design.md format) generated from `03_UI_Spec.md`; 03 wins on conflict | agent-readable design grounding without a second design system |
| D-10 | 2026-11-25 | Agent design tooling: Impeccable 4.11.0 + Vercel web-design-guidelines 1.1.0 skills, Playwright MCP 0.0.86 (system Chromium); Taste Skill rejected | product-UI (Operate) fit; Taste targets marketing sites and adds a Stop hook |
| D-11 | 2026-11-25 | Solo developer builds the whole project; plan steps have no owners and run in order; 12-week schedule kept | user decision (originally a two-person split) |
| D-12 | 2026-11-25 | Relative imports use `.js` extensions; package `src` type-checked without Node types, `test/` with them | one import style valid under Bundler and NodeNext; keeps shared/crypto browser-safe |
| D-13 | 2026-11-25 | Pre-paint theme bootstrap is an external `public/theme-boot.js`, not an inline script (UI §1.3 corrected) | MV3 extension-page CSP `script-src 'self'` blocks inline scripts |
| D-14 | 2026-11-25 | `VALIDATION_ERROR.details` may include `formErrors` next to `fieldErrors`; rate limiting is switched off by an app option (`createApp({ rateLimit: { enabled } })`), not an env var | `.strict()` unknown-key errors have no field to attach to; keeps TRD §4.1 env table unchanged while tests can disable limits |
| D-15 | 2026-11-30 | `apps/api/test/tsconfig.json` adds the `DOM` lib for API **tests** only; API `src` keeps `lib: ["ES2023"]` | API integration tests (wire round trip 2.10, canary 4.7) run the real `@securevault/crypto`, whose public types use Web Crypto `CryptoKey`; same split as D-12 |
| D-16 | 2026-11-30 | New session-storage key `sv.lock.v1` (`{reason}`) in the §5.3 storage map | `lockReason` (AppFlow §2) must survive a service-worker restart: an idle/manual lock would otherwise be reported as `browser_restart`; session storage is cleared on browser restart, which is exactly when `browser_restart` is correct |
| D-17 | 2026-11-30 | Token implementation: light tokens in a Tailwind `@theme` block with the default palette removed (`--color-*: initial`), dark overrides under `[data-theme="dark"]`; category tokens named `--color-cat-*`; shadows via `--elevation-*` indirection; extra tokens `--color-on-*`, `--color-danger-button` (all values from UI §1.2/DESIGN.md) | `@theme inline` with spec-named vars emits a self-referencing `--color-x: var(--color-x)`; Tailwind inlines literal shadows so dark overrides wouldn't apply; only token classes can exist |
| D-18 | 2026-11-30 | Two PAGE messages added to §7: `recovery.status` (Recovery Key `createdAt` from `GET /vault/keys` + confirmed flag) and `recovery.confirm` (sets `sv.recoveryConfirmed.v1[userId]`) | D8/D11/D17 need the confirmation flag and creation date, keyed by `userId`, which only the background knows; letting pages read `sv.auth.v1` would expose the token to UI code |
| D-19 | 2026-11-30 | Plan 3.17 heuristic example changed from `PHPSESSID` to `session_id` (algorithm §11.4 unchanged) | `PHPSESSID` is an exact entry in the pinned OCD CSV (Functional, PHP.net) — as are `ASP.NET_SessionId` and `XSRF-TOKEN`, and `JSESSIONID` matches a wildcard — so §11.4 steps 1–2 classify them before the heuristic; tests assert that |
| D-20 | 2026-11-30 | Autofill is **user-initiated**: an exact-origin match shows a "Fill with SecureVault" chip (and the chooser on field focus); nothing fills on page load. PRD F9/US-13/§6 latency, AppFlow C1, §10.3, UI §8, plan 3.24/4.3/4.9 updated | User decision D-A (2026-11-30): the submitted proposal (FR-05, §3.1) says autofill happens only when initiated by the user and evaluators grade against it; all other autofill safeguards (exact origin, top frame, visible fields, no signup forms) unchanged |
| D-21 | 2026-12-01 | Accessibility pass (plan 4.10): chooser active row adds a 1 px inset accent ring to the surface-2 tint (UI §8); controls keep their drawn sizes but get ≥ 24 px hit targets (Toggle/Checkbox wrapped with their text in one `<label>`, stand-alone links `min-h-[24px]`, range input 24 px tall); badge/chip pill sized in px (20 px / 12 px) so the popup's 14 px root can't shrink it below 11 px; card titles are `<h2>` styled `text-h3` | Dark `surface-2` = `surface-raised` made the keyboard-active row invisible; WCAG 2.2 2.5.8 target size and heading order (UI §9.7, §9.1) |
| D-22 | 2026-12-01 | Permissions vs proposal NFR-05: the proposal lists `cookies`, `storage`, `activeTab` and host permissions; the manifest (§5.1) keeps `cookies`, `storage` and host access (`<all_urls>`), drops `activeTab`, and adds `tabs`, `webNavigation`, `webRequest`, `alarms` — each justified in §5.2 and shown to the user in D18 → Permissions. Still no `scripting`, `declarativeNetRequest`, `web_accessible_resources` or `externally_connectable` | `activeTab` grants access only for one tab after a toolbar click, but the save banner and fill chip run on every login page and the tracker records visits passively, which needs persistent host access; `tabs` gives the background the active tab's URL without a gesture (popup P1, capture per tab); `webNavigation` + `webRequest` record the visit and third-party hostnames (observation only, nothing blocked); `alarms` drive the idle lock and history pruning. Report wording: NFR-05 is met in intent — least privilege for the features in PRD §4, each permission justified |
| D-23 | 2026-12-01 | Security review (plan 4.11): (1) the background also limits `storage.local` to `TRUSTED_CONTEXTS` at startup (it already did for `storage.session`); (2) zod runs `jitless` (`packages/shared/src/zod-config.ts`) | (1) `storage.local` holds the auth token and cookie history and Chrome lets content scripts read it by default; the content script never uses `chrome.storage`, so nothing breaks (E2E: content-script read now throws). (2) §12.13 no `eval`/`new Function`: zod otherwise probes `Function('')` (a CSP violation report in the extension) and compiles parsers with `new Function` on the API |
| D-24 | 2026-12-01 | Cookie recorder attributes top-level requests by Chrome `documentId` (§11.2 steps 1–2, `sv.tabs.v1` gains optional `documentId` and `early`) | Found by the full E2E run during 4.11 and measured in Chromium: in ~3 % of reloads `webRequest.onCompleted` for a page's subresource is dispatched *before* that page's `webNavigation.onCommitted` (with a provisional `frameId`, earlier `timeStamp`, same `documentId`), so the commit reset dropped the third-party host. Buffering by `documentId` fixed it (200 reloads: 6 early events, 0 misses) and also stops late requests of the previous page counting for the new one |
| D-25 | 2026-12-13 | D14 Encrypted (as stored on server) tab shows only `Ciphertext + tag (Base64)` [Copy] per field; the `IV (Base64)` block is removed. UI-only: §9 crypto, the `vault.getEncrypted` DTO, API responses and the DB keep the IV unchanged. PRD F6/US-09, AppFlow D14, plan 4.15, traceability FR-11, README demo step 5 updated | User request (2026-12-13) to simplify the encrypted view. The footnote still states the 96-bit IV, and `psql` (README demo step 6) still shows the stored IV |
| D-26 | 2026-12-13 | D14 tab order is **Encrypted (as stored on server)** then **Decrypted**, and Encrypted is selected whenever a detail page opens; Decrypted is shown only after the user clicks it. `vault.getEncrypted` is therefore sent on open (previously on first Encrypted click). UI-only: §9 crypto, message/API contracts and DB unchanged; password still masked until [Show] (`reveal:true` only on Show/Copy). AppFlow D14 + route table, PRD US-09, plan 4.16 updated | User request (2026-12-13): lead with the zero-knowledge proof (what the server stores) and keep decrypted data off screen until asked for |
| D-27 | 2026-12-13 | **Verified capture** (registration save + password-change update): the save/update banner is offered only after the page showed success — pending captures start unverified, the content script reports `capture.outcome` (success / failure / unknown) from page signals, unverified captures expire after 15 s, HTML-validation failures aren't captured. `capture.submitted` gains `formKind` + optional `currentPassword` (change forms pick the account by current password → username → only account; ambiguous → no prompt); update targets the saved item id (no duplicates; URL and, unless changed, username kept). Banner shows the URL and a same-origin [Show] via new `capture.reveal` (§12.4 narrowed exception). PRD F8/US-11/US-12, AppFlow C4 + capture sequence, §5.3, §7, §10.5, §12.4, UI §8, DESIGN.md, plan 4.17–4.21 updated | User request (2026-12-13): save after account registration and update after a password change, only on sufficient evidence of success; user decisions: (1) a login with a different password still offers Update, but only after verified success; (2) [Show] in the banner, same origin only — the page itself typed that password, so returning it to the same origin's content script discloses nothing new, and only on click; (3) verification applies to every capture, login included. Limitations: heuristic page signals (English messages); a silent failure followed by the user navigating away within 15 s can read as success — the user still has to confirm; cross-origin redirects show the banner without [Show] |
| D-28 | 2026-12-13 | **Review fixes for D-27 + vault lock race.** (1) *Lock race (pre-existing, High):* a vault operation in flight when the vault locked could write `sv.vault.v1` (the DEK) and `sv.vaultCache.v1` back after `lock()` removed them, leaving the vault effectively unlocked and a pending captured password kept. Fix: a synchronous in-memory vault epoch (`storage.ts` `vaultEpoch`/`bumpVaultEpoch`), bumped on unlock, lock, account-session clear and sign-in; `withDek` and cache writes re-check it before writing and fail with `VAULT_LOCKED`. (2) Capture retention: the idle alarm purges expired captures; a capture written after a lock is removed. (3) Verification: page copy such as "Welcome to …" no longer counts as success while the registration/change form is still shown (only definite success messages, never for login). (4) Change forms send a username only from a field that is clearly a username, so a "Full name" field can't overwrite the saved username. §10.5 updated; plan 4.22 | Final security review of D-27 (user request 2026-12-13; lock-race fix approved by the user). Regression tests fail with the epoch guard disabled (counterfactual run) |
