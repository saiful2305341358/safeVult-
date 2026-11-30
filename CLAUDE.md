# CLAUDE.md — SecureVault

SecureVault is a Chrome MV3 extension: a zero-knowledge password manager (save prompt + user-initiated exact-origin autofill (D-20), AES-256-GCM client-side encryption) plus a password-free cookie privacy tracker. Backend: Node 24 + Express 5 + PostgreSQL 18 storing only ciphertext. Solo-developer, 12-week capstone (one person builds everything).

## Before ANY task — read the spec (mandatory)

Read these files in order **before writing or changing code**, every session. They are the source of truth; code must match them.

1. `docs/01_PRD.md` — problem, personas, user stories, **Out of Scope (non-goals)**
2. `docs/02_AppFlow.md` — screens, routes, state machine, button actions, error/empty copy
3. `docs/03_UI_Spec.md` — design tokens, typography, spacing, component states
4. `docs/04_TRD.md` — locked stack + exact versions, folder structure, message/API contracts, crypto spec, **security constraints (§12)**
5. `docs/05_Schema.md` — SQL schema, RLS, auth flows
6. `docs/06_Plan.md` — the ordered checklist; find your step here
7. `DESIGN.md` — **for any UI task**: agent-readable design system (same values as `docs/03_UI_Spec.md`, which wins on conflict)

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

## Frontend design engineering rules (UI work only)

Applies to popup, dashboard, and content-script UI. Installed tools: skills `impeccable` and `web-design-guidelines` (`.claude/skills/`, pinned in `skills-lock.json`), Playwright MCP server `playwright` (local scope, system Chromium).

1. **Design-system grounding.** Read `./DESIGN.md` before creating or modifying any UI component. Use only its colors, type scale, spacing, radii, shadows, and component specs — through the Tailwind theme classes in `apps/extension/src/ui/theme/`, never raw hex. A token change must update `DESIGN.md`, `docs/03_UI_Spec.md`, and `tokens.css` together.
2. **Anti-slop governance (Impeccable).** Our surfaces are Impeccable **Operate** mode; our spec docs are the brief and win over the skill's taste. Never: gradient text (e.g. purple-to-blue headlines), emoji or emoji icon tiles (use lucide icons), glassmorphism, hero sections, stock imagery. Fixed calibration (replaces Taste sliders): **design variance LOW** (consistent, familiar patterns), **motion LOW** (120–300 ms, functional only, honors reduced motion), **density MEDIUM-HIGH** (scannable tool UI). Before marking a UI step done, run `/impeccable audit <target>` then `/impeccable polish <target>` and fix findings that don't conflict with the specs. Do not run `/impeccable document`, redesign, `bolder`, or `overdrive` without asking — they would rewrite the agreed design.
3. **UX & accessibility audit (Vercel Web Interface Guidelines).** Run the `web-design-guidelines` skill on changed UI files. Hit targets ≥ 24 × 24 px (desktop-only product; no 44 px mobile rule needed). Never disable zoom (`user-scalable=no` / `maximum-scale=1` forbidden). Every async form submit or action button shows its loading state (spinner, `aria-busy`, disabled) while pending.
4. **Closed-loop browser QA (Playwright MCP).** After building or changing a screen: `npm run build:ext`, open it in the Playwright MCP browser, interact with its buttons, and take screenshots (`browser_take_screenshot`) in **light and dark** themes at real sizes — popup 380 × 560, dashboard 1280 × 800 and 900 × 800, content widgets on the fixture login pages. Check that no close (×) button, CTA, badge, or text overflows its card or overlaps other content, that focus rings are visible, and that copy matches `docs/02_AppFlow.md`. Fix every visual bug before completing the task. Extension pages are opened as `chrome-extension://<id>/popup.html` and `…/dashboard.html#/<route>` with the built extension loaded (setup in plan step 0.6). Setup details: `browser_resize` to the target size first; call `browser_take_screenshot` **without** `filename` (or with `.playwright-mcp/<name>.png`) — a bare filename is saved in the repo root. The MCP browser loads `apps/extension/.output/chrome-mv3` at launch (config: git-ignored `.playwright-mcp/config.json`), so after `npm run build:ext` call `browser_close` to relaunch with the new build. The extension ID is fixed by the checkout path; read it from `chrome://extensions` or the service-worker URL.

## Where things live

`packages/shared` (contracts) · `packages/crypto` (pure crypto) · `apps/api` (Express) · `apps/extension` (WXT: `entrypoints/`, `src/background`, `src/content`, `src/popup`, `src/dashboard`, `src/ui`). Full tree: TRD §3.
