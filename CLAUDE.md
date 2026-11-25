# CLAUDE.md — SecureVault

SecureVault is a Chrome MV3 extension: a zero-knowledge password manager (save prompt + automatic exact-origin autofill, AES-256-GCM client-side encryption) plus a password-free cookie privacy tracker. Backend: Node 24 + Express 5 + PostgreSQL 18 storing only ciphertext. Two-person, 12-week capstone.

## Before ANY task — read the spec (mandatory)

Read these files in order **before writing or changing code**, every session. They are the source of truth; code must match them.

1. `docs/01_PRD.md` — problem, personas, user stories, **Out of Scope (non-goals)**
2. `docs/02_AppFlow.md` — screens, routes, state machine, button actions, error/empty copy
3. `docs/03_UI_Spec.md` — design tokens, typography, spacing, component states
4. `docs/04_TRD.md` — locked stack + exact versions, folder structure, message/API contracts, crypto spec, **security constraints (§12)**
5. `docs/05_Schema.md` — SQL schema, RLS, auth flows
6. `docs/06_Plan.md` — the ordered checklist; find your step here

If the user's request conflicts with these docs, point out the conflict and ask before proceeding.

## Workflow

1. Open `docs/06_Plan.md`, take the **first unchecked step whose dependencies are done** (or the step the user names). One step per task.
2. Re-read the doc sections listed in that step's *Refs*.
3. Implement only that step. Write/extend tests in the same step.
4. Verify: `npm run typecheck && npm run lint && npm test` (plus the step's *Done when* checks).
5. **Update `docs/06_Plan.md` after every completed step:** tick `[x]`, append `— done YYYY-MM-DD`, add a Progress log row (summary, files, deviations). Blocked → mark `[!]` with reason and stop.
6. If you had to change a spec, update that doc and add a row to `docs/04_TRD.md` §16 Decision Log. Never change a spec silently.

## Commands

| Task | Command |
|---|---|
| Install | `npm install` (Node 24.22.3 — see `.nvmrc`) |
| Start Postgres + Mailpit | `npm run db:up` (Mailpit UI http://localhost:8025) |
| Migrate | `npm run db:migrate` |
| Run API | `npm run dev:api` (http://localhost:8080/api/v1) |
| Run extension (dev) | `npm run dev:ext` |
| Build extension | `npm run build:ext` → `apps/extension/.output/chrome-mv3/` |
| All checks | `npm run check` (typecheck + lint + test) |
| Single workspace tests | `npm -w @securevault/api test` (etc.) |
| E2E | `npm run test:e2e` |

## Non-negotiable rules (from `docs/04_TRD.md` §12)

- Only the **background service worker** holds the DEK and auth token and calls the API. Popup/dashboard/content scripts use typed runtime messages.
- Never send or store plaintext URL/username/password, Master Password, DEK, KEK, or Recovery Key outside the extension. Never log secrets.
- DEK lives only in `chrome.storage.session` (TRUSTED_CONTEXTS) and non-extractable `CryptoKey`s.
- Autofill origin comes from `sender` (never message payload); exact-origin match, top frame, visible fields, HTTPS or localhost only; no autofill on signup forms.
- **Cookie values are never read into stored objects, displayed, logged, or sent.** Visit history never leaves the device.
- Vault DB access only through `withUserTx()` (RLS). Parameterized SQL only. zod-validate every API body and runtime message (`.strict()`).
- Crypto parameters, AAD strings, and formats are fixed by TRD §9 — do not change them.

## Conventions

- TypeScript strict, ESM, named exports, files `kebab-case.ts`, components `PascalCase.tsx`. No `any`, no floating promises.
- Use only dependencies and **exact versions** listed in TRD §2. Do not add packages, upgrade versions, or swap libraries without asking.
- UI: use tokens from `docs/03_UI_Spec.md` via Tailwind theme classes; no raw hex in components; copy text verbatim from `docs/02_AppFlow.md`.
- Errors: throw `AppError(code, …)`; codes from `@securevault/shared`.
- Mark security-relevant code with `// SECURITY: TRD §12.<n>`.
- Do not build anything listed in PRD §7 (Out of Scope).
- Commit only when the user asks.

## Where things live

`packages/shared` (contracts) · `packages/crypto` (pure crypto) · `apps/api` (Express) · `apps/extension` (WXT: `entrypoints/`, `src/background`, `src/content`, `src/popup`, `src/dashboard`, `src/ui`). Full tree: TRD §3.
