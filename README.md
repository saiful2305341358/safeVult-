# SecureVault

A browser-based **zero-knowledge password manager** and **cookie privacy tracker**, built as a Chrome Manifest V3 extension with a Node.js API. 12-week solo capstone project.

- **Password manager.** It offers to save a login after you sign in, and when you come back to the same site a **"Fill with SecureVault"** chip appears in the field — nothing is filled until you click it (or pick an account). URLs, usernames and passwords are encrypted on your device (AES-256-GCM, with a key derived from your Master Password by Argon2id) before upload. The server stores **only ciphertext**.
- **Safe autofill.** It fills only on an exact origin match, in the top-level frame, into visible fields, and only over HTTPS (or localhost). It never fills signup forms.
- **Recovery.** A one-time Recovery Key (shown once, never sent to the server) plus an email code lets you set a new Master Password without losing your logins.
- **Cookie tracker.** No account needed. It records the sites you visit and explains each site's cookies (first- or third-party, who set them, how long they last, what they are for) in plain language. It **never reads cookie values**, and your visit history never leaves the device.

> **Status:** feature-complete; every automatable plan step through 4.12 is done. Steps that need a person — Postman run-through (1.15, 2.11), popup timing on a real news site (3.21), the real-site smoke test (3.27) and the usability test (4.13) — are prepared and marked *waiting on human* in [docs/06_Plan.md](docs/06_Plan.md).

## Tech stack

| Layer | Technology |
|---|---|
| Extension | WXT, React 19, Tailwind CSS 4, TypeScript (Chrome MV3) |
| Crypto | Web Crypto (AES-256-GCM, HKDF, PBKDF2 fallback), Argon2id via `hash-wasm` |
| API | Node.js 24, Express 5, zod, pino |
| Database | PostgreSQL 18 with row-level security |
| Dev email | Mailpit |
| Tests | Vitest, Testing Library, supertest, Playwright, Postman/Newman |

## Repository layout

```
apps/
  api/          Express REST API (/api/v1) and SQL migrations
  extension/    WXT extension: popup, dashboard, background worker, content scripts
    e2e/        Playwright end-to-end tests + fixture site (localhost:5174)
packages/
  shared/       Shared contracts: zod schemas, constants, error codes
  crypto/       Pure crypto and encoding helpers
docs/           Specification (PRD, app flow, UI spec, TRD, schema, plan) and test records
postman/        API collection + environment
docker/         Local Postgres bootstrap
```

## Getting started

**Prerequisites:** Node.js 24.22.3 (see [.nvmrc](.nvmrc)), Docker, and Chrome 120 or later.

```bash
nvm use
npm install

# Environment: copy the examples, then set CODE_PEPPER (openssl rand -hex 32)
cp apps/api/.env.example apps/api/.env
cp apps/extension/.env.example apps/extension/.env

npm run db:up        # Postgres + Mailpit (inbox at http://localhost:8025)
npm run db:migrate   # apply the schema
npm run dev:api      # API at http://localhost:8080/api/v1
```

**Load the extension:**

1. `npm run build:ext` (output: `apps/extension/.output/chrome-mv3/`).
2. Open `chrome://extensions`, switch on **Developer mode**, click **Load unpacked** and choose `apps/extension/.output/chrome-mv3/`.
3. Pin SecureVault from the puzzle-piece menu. The toolbar icon opens the popup; **Open Password Manager** opens the dashboard.

For development with reload-on-save use `npm run dev:ext` instead.

The extension only talks to an HTTPS API (or `http://localhost`); the build fails otherwise. The credentials in `.env.example` and `docker/postgres/init.sql` are for local development only.

## Demo script for evaluators (≈ 10 minutes)

Run the setup above, load the extension, and start the fixture site in a second terminal — it serves simple login pages on `http://localhost:5174` (autofill and capture are allowed on localhost):

```bash
npx -w @securevault/extension tsx e2e/fixture-server.ts
```

1. **Account.** Dashboard → **Create account** → enter an email and account password → open Mailpit (http://localhost:8025), copy the 6-digit code → **Verify**.
2. **Vault.** Choose a Master Password → **Create vault**. The **Recovery Key** is shown once: copy or download it, tick the checkbox, **Continue**.
3. **Save via banner.** Open http://localhost:5174/login.html, type any username and password, press Enter. The page navigates to "Signed in"; once SecureVault sees the login succeeded, the **"Save password for localhost:5174?"** banner appears (URL, username, masked password, [Show]) → **Save** → "Saved ✓". The full lifecycle works the same way on http://localhost:5174/register.html (create account → Save; an email containing `taken` is rejected and nothing is offered) and http://localhost:5174/change-password.html (→ **Update** of the saved entry; current password `wrong-current` is rejected and nothing is offered).
4. **User-initiated autofill.** Open http://localhost:5174/login.html again: the fields stay empty and a **Fill with SecureVault** chip sits in the username field. Click it → both fields fill (teal outline for 2 s). Try http://localhost:5176/login.html (different port) and http://localhost:5174/signup.html: no chip.
5. **Ciphertext in the extension.** Dashboard → **All passwords** → open the login → **Encrypted (as stored on server)** tab: the ciphertext (+ GCM tag) of the URL, username and password.
6. **Ciphertext in the database.** The server has nothing else:

   ```bash
   docker compose exec postgres psql -U postgres -d securevault -c "SELECT id, encode(url_iv, 'base64') AS url_iv, left(encode(url_ct, 'base64'), 24) || '…' AS url_ct, left(encode(username_ct, 'base64'), 24) || '…' AS username_ct, left(encode(password_ct, 'base64'), 24) || '…' AS password_ct, version FROM vault_items ORDER BY updated_at DESC LIMIT 5;"
   ```

   Account passwords are bcrypt hashes; session tokens and email codes are stored only as hashes (`SELECT email, left(password_hash, 7) FROM users;`).
7. **Lock and unlock.** Sidebar → **Lock now** → the dashboard asks for the Master Password; on the fixture page the chip becomes **Unlock SecureVault**.
8. **Recovery.** On the unlock screen → **Forgot Master Password?** → send the code (Mailpit) → enter the code and the Recovery Key → choose a new Master Password → the vault opens with every login intact.
9. **Cookie tracker.** Open http://localhost:5174/cookies.html (sets `session_id` and `_ga`, and loads an image from 127.0.0.1:5175). Toolbar icon → **This site**: totals, first-/third-party groups, categories (Essential, Analytics, …). **History** lists the site; values are never shown or stored.
10. **Settings.** Auto-lock time, theme, pause tracking, clear history, change Master Password, delete account.

## Testing

| Command | What it does |
|---|---|
| `npm run check` | Typecheck, lint, and all unit/integration tests (the database must be running) |
| `npm test` | All Vitest projects (shared, crypto, API with a real Postgres, extension with jsdom) |
| `npm run test:coverage` | Tests with coverage; **fails below the gates** crypto ≥ 90 %, API ≥ 80 %, extension background ≥ 70 % (lines) |
| `npm run test:e2e` | Playwright end-to-end suite (see below) |
| `npm run test:e2e:bench` | Performance bench (unlock with 200 items, autofill, popup) |
| `npm run build:ext` | Production build of the extension |
| `npm run cookie-db` | Rebuild the cookie classification data from the pinned Open Cookie Database CSV |
| `npm run db:down` / `npm run db:reset` | Stop the services / recreate and migrate the dev database |
| `npm run format` | Format with Prettier |

**End-to-end tests** need `npm run db:up`, `apps/api/.env` with `TEST_DATABASE_URL`, and Playwright's Chromium (`npx playwright install chromium`; or set `SV_E2E_CHROMIUM` to a Chromium binary). The suite builds the extension against a test API it starts on port 8081 (test database) and serves the fixture site itself. It covers onboarding, save and autofill, chooser and update, security negatives (cross-origin iframe, other port, honeypot, signup form, locked hint, storage isolation), idle lock, browser restart, recovery, the cookie tracker, a plaintext canary scan of `pg_dump` and API logs, and an accessibility audit of every screen in light and dark.

**Postman:** import `postman/SecureVault.postman_collection.json` and `postman/SecureVault.postman_environment.json`, set `email` in the environment, and run the folders in order, copying codes from Mailpit when a request asks for one. 37 requests, 105 assertions.

Test records: [security review](docs/test-records/4.11-security-review.md) · [real-site smoke test](docs/test-records/3.27-real-site-smoke-test.md) · performance and other results in the [progress log](docs/06_Plan.md).

## Security design

The full threat model and constraints are in [docs/04_TRD.md](docs/04_TRD.md) §12, with evidence per rule in the [security review](docs/test-records/4.11-security-review.md). In short:

- Only the extension's background service worker holds the decryption key and the session token. The key lives in `chrome.storage.session` and in non-extractable `CryptoKey`s; both storage areas are closed to content scripts.
- The Master Password, the data-encryption key and the Recovery Key never leave the extension.
- Content scripts get one password per click, only for an exact-origin match; the page origin comes from the browser, never from the message.
- Session tokens and email codes are stored only as hashes. Account passwords use bcrypt (cost 12), with lockout, rate limiting and enumeration-safe responses.
- Vault tables are isolated per user by PostgreSQL row-level security. All SQL is parameterized; every request body and runtime message is validated with strict zod schemas.

## Documentation

1. [Product requirements](docs/01_PRD.md)
2. [App flow](docs/02_AppFlow.md)
3. [UI spec](docs/03_UI_Spec.md) and [design system](DESIGN.md)
4. [Technical requirements](docs/04_TRD.md) (decision log in §16)
5. [Database schema](docs/05_Schema.md)
6. [Build plan and progress log](docs/06_Plan.md)

## Credits

Cookie classifications come from the [Open Cookie Database](https://github.com/jkwakman/Open-Cookie-Database) by Jaap Kwakman and contributors (Apache-2.0; see `apps/extension/data/open-cookie-database/`). The Public Suffix List ships inside `tldts` (MPL-2.0). Icons are [Lucide](https://lucide.dev) (ISC).

The agent design skills in `.claude/skills/` are vendored from [pbakaus/impeccable](https://github.com/pbakaus/impeccable) and [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills), under their respective licenses. The pinned commits are in [skills-lock.json](skills-lock.json).

## License

[MIT](LICENSE) © 2026 Saiful Islam. Vendored third-party data and skills keep their own licenses.
