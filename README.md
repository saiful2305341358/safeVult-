# SecureVault

A browser-based **zero-knowledge password manager** and **cookie privacy tracker**, built as a Chrome Manifest V3 extension with a Node.js API. 12-week solo capstone project.

- **Password manager.** It offers to save a login after you sign in and fills it with one click ("Fill with SecureVault") when you come back to the same site. URLs, usernames and passwords are encrypted on your device (AES-256-GCM, with a key derived from your Master Password) before upload. The server stores **only ciphertext**.
- **Safe autofill.** It fills only on an exact origin match, in the top-level frame, into visible fields, and only over HTTPS (or localhost). It never fills signup forms.
- **Cookie tracker.** No account needed. It records the sites you visit and explains each site's cookies (who set them, how long they last, what they are for) in plain language. It **never reads cookie values**, and your visit history never leaves the device.

> **Status:** in development. The foundation (phase 0) and the account and authentication API (phase 1, steps 1.1–1.13) are done. The vault, the extension UI and the cookie tracker are next. Progress is tracked in [docs/06_Plan.md](docs/06_Plan.md).

## Tech stack

| Layer | Technology |
|---|---|
| Extension | WXT, React 19, Tailwind CSS 4, TypeScript (Chrome MV3) |
| Crypto | Web Crypto (AES-256-GCM), Argon2id via `hash-wasm` |
| API | Node.js 24, Express 5, zod, pino |
| Database | PostgreSQL 18 with row-level security |
| Dev email | Mailpit |
| Tests | Vitest, Testing Library, Playwright |

## Repository layout

```
apps/
  api/          Express REST API (/api/v1) and SQL migrations
  extension/    WXT extension: popup, dashboard, background worker, content scripts
packages/
  shared/       Shared contracts: zod schemas, constants, error codes
  crypto/       Pure crypto and encoding helpers
docs/           Specification (PRD, app flow, UI spec, TRD, schema, plan)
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
npm run dev:ext      # extension in dev mode
```

To load a production build, run `npm run build:ext`, then load `apps/extension/.output/chrome-mv3/` as an unpacked extension at `chrome://extensions`.

The credentials in `.env.example` and `docker/postgres/init.sql` are for local development only.

## Scripts

| Command | What it does |
|---|---|
| `npm run check` | Typecheck, lint, and test (the database must be running) |
| `npm test` | Run all Vitest projects |
| `npm run test:coverage` | Tests with coverage |
| `npm run db:down` / `npm run db:reset` | Stop the services / recreate and migrate the dev database |
| `npm run format` | Format with Prettier |

## Security design

The full threat model and constraints are in [docs/04_TRD.md](docs/04_TRD.md) §12. In short:

- Only the extension's background service worker holds the decryption key and the session token. The key lives in `chrome.storage.session` and in non-extractable `CryptoKey`s.
- The Master Password, the data-encryption key and the Recovery Key never leave the extension.
- Session tokens and email codes are stored only as hashes. Account passwords use bcrypt (cost 12), with lockout and rate limiting.
- Vault tables are isolated per user by PostgreSQL row-level security. All SQL is parameterized.

## Documentation

1. [Product requirements](docs/01_PRD.md)
2. [App flow](docs/02_AppFlow.md)
3. [UI spec](docs/03_UI_Spec.md) and [design system](DESIGN.md)
4. [Technical requirements](docs/04_TRD.md)
5. [Database schema](docs/05_Schema.md)
6. [Build plan and progress log](docs/06_Plan.md)

## Credits

The agent design skills in `.claude/skills/` are vendored from [pbakaus/impeccable](https://github.com/pbakaus/impeccable) and [vercel-labs/agent-skills](https://github.com/vercel-labs/agent-skills), under their respective licenses. The pinned commits are in [skills-lock.json](skills-lock.json).

## License

[MIT](LICENSE) © 2026 Saiful Islam. Vendored third-party skills in `.claude/skills/` keep their own licenses.
