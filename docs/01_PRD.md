# 01 — Product Requirements Document (PRD)

**Product:** SecureVault — A Browser-Based Password Manager and Cookie Privacy Tracker
**Form factor:** Chrome Manifest V3 extension (popup + built-in React dashboard + content scripts) backed by a Node.js/Express REST API and PostgreSQL.
**Status:** MVP spec, locked for the 12-week capstone. Derived from the team's capstone proposal (v3, kept outside this repository); these `docs/` files supersede it for development.
**Developer:** one developer (solo) designs, builds, tests, and owns every part of the project — extension, dashboard, cookie tracker, crypto, API, and database — with AI coding-agent assistance.

---

## 1. Problem

### 1.1 Credentials
People reuse passwords because remembering a unique strong password for every site is unrealistic. Browser password managers (Google Password Manager, Firefox Password Manager) fix the *convenience* problem by saving passwords and filling them automatically, but users cannot see how their data is stored, and any password manager whose server can decrypt credentials turns one breach into a breach of every account. Extensions that autofill without strict origin checks can also leak credentials to lookalike domains, hidden fields, or embedded frames.

**We need:** a password manager that is *as effortless as Chrome's* (save prompt after login, one-click fill on return) while the server stores **only ciphertext** that users can inspect for themselves.

### 1.2 Cookies
Every page visit sets first-party cookies and often third-party analytics/advertising cookies. Chrome only exposes these through developer tools or buried settings. Users cannot answer: *"Which cookies did this site put in my browser, who set them, how long do they last, and what are they for?"*

**We need:** a zero-login tracker that automatically records the sites a user visits and explains each site's cookies in plain language — without ever reading or storing cookie values.

---

## 2. Target users & personas

**Primary audience:** any desktop internet user on Google Chrome (or another Chromium browser) who logs into several websites and is curious or concerned about online tracking. No technical knowledge assumed.

| Persona | Profile | Goals | Pain today |
|---|---|---|---|
| **Rafi — the busy student** (primary) | 21, uses university portal, email, banking, 3 social apps, shopping sites. Laptop with Chrome. | Never type or remember passwords; one strong password per site. | Reuses 2 passwords everywhere; forgets which variant he used. |
| **Nadia — the privacy-curious professional** (secondary) | 32, office worker, reads news sites, shops online. | Understand who is tracking her and how long cookies last. | Developer tools are confusing; cookie banners don't tell the full story. |
| **Evaluator — capstone examiner** (stakeholder) | Course teacher / panel. | Verify zero-knowledge claims and security engineering. | Needs to *see* that the database holds only ciphertext. |

---

## 3. Product principles (tie-breakers for every decision)

1. **Effortless like Chrome.** Saving = one click. Filling = zero clicks for a single saved account.
2. **Server never sees plaintext.** URLs, usernames, passwords are encrypted on the device before upload. The Master Password, DEK, and Recovery Key never leave the extension.
3. **Fill only where it is safe.** Exact origin match, top-level frame, visible fields, HTTPS (or localhost).
4. **Cookie metadata, never cookie values.** Values are dropped at the moment they are read.
5. **Local-first privacy for browsing data.** Visit history never leaves the browser.
6. **Simple over clever.** Solo-developer, 12-week scope. If a feature is not in this PRD, it is not built.

---

## 4. MVP feature set

| # | Module | Feature | Proposal ref |
|---|---|---|---|
| F1 | Account | Register (email + account password), verify email with 6-digit code, log in/out, reset account password by email code, delete account | FR-01 |
| F2 | Vault | Set Master Password, create vault (DEK + KEK wrapping), Recovery Key shown once | FR-01, FR-06 |
| F3 | Vault | Unlock once per browser session; auto-lock on browser restart or idle timeout (default 30 min) | FR-01 |
| F4 | Vault | Client-side AES-256-GCM encryption of URL, username, password with per-field IV + AAD | FR-03 |
| F5 | Vault | Credential CRUD + search in dashboard | FR-02 |
| F6 | Vault | Encrypted record view (Base64 ciphertext + tag exactly as stored; IV kept in storage but not displayed, D-25) | FR-11 |
| F7 | Vault | Password generator (length, character classes) | FR-04 |
| F8 | Autofill | Chrome-style Save / Update prompt after a **verified successful** login, registration or password change (D-27) | FR-04 |
| F9 | Autofill | User-initiated exact-origin autofill ("Fill with SecureVault" chip, account chooser; nothing fills without a click — D-20); locked hint | FR-05 |
| F10 | Recovery | Forgot Master Password → email code + Recovery Key → new Master Password; regenerate Recovery Key | FR-06 |
| F11 | Cookies | Automatic visit + third-party-domain recording; cookie metadata read per site | FR-07 |
| F12 | Cookies | Popup "This site" view: counts, first/third-party grouping, flags, expiry, purpose + provider labels | FR-08 |
| F13 | Cookies | Popup "History" view: browse/search visited sites, detail view, clear all, pause tracking, 30-day retention | FR-09 |
| F14 | Shell | Popup "Open Password Manager" button; vault status chip | FR-10 |
| F15 | Settings | Theme (system/light/dark), idle timeout, tracking pause, change Master Password, sign out, delete account | NFR-02 |

---

## 5. User stories (MVP)

Format: **ID — As a … I want … so that …** → *Acceptance criteria (AC)*. Every story must be demonstrable in the final build. Screen/route names refer to `02_AppFlow.md`.

### Account & vault lifecycle
- **US-01** — As a new user, I want to create an account with my email and a password so that my encrypted vault can sync to the server.
  *AC:* email validated (RFC-ish, ≤254 chars, lower-cased); account password 8–64 chars and ≤ 72 UTF-8 bytes (bcrypt limit); response is the same whether or not the email already exists; a 6-digit code is emailed.
- **US-02** — As a new user, I want to verify my email with a 6-digit code so that the account is proven to be mine.
  *AC:* code expires after 10 min; max 5 wrong attempts per code; "Resend code" available after 60 s; successful verification signs me in.
- **US-03** — As a verified user, I want to choose a Master Password so that only I can decrypt my vault.
  *AC:* min 12 chars, strength meter shown, must type it twice; vault keys created client-side; nothing secret is sent to the server.
- **US-04** — As a user setting up my vault, I want to see a Recovery Key exactly once so that I can recover my vault if I forget my Master Password.
  *AC:* shown as `XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX`; Copy + Download (.txt) buttons; I must tick "I have saved my Recovery Key" before continuing; it is never shown again.
- **US-05** — As a returning user, I want to unlock my vault once per browser session so that autofill works everywhere without repeated prompts.
  *AC:* unlock takes ≤ 2 s; vault stays unlocked until browser close or idle timeout; wrong Master Password shows "Incorrect Master Password" with no detail.
- **US-06** — As a user, I want the vault to lock automatically so that someone using my computer later cannot read my passwords.
  *AC:* locks on browser restart (session storage cleared) and after the configured idle minutes; open dashboard tabs redirect to Unlock with a toast.
- **US-07** — As a user who forgot my account password, I want to reset it by email code so that I can sign in again.
  *AC:* reset revokes all existing sessions; vault data is untouched (still needs Master Password).

### Password management
- **US-08** — As a user, I want to add, view, edit, search, and delete saved logins in the dashboard.
  *AC:* search filters by site/username client-side; delete asks for confirmation; edits use optimistic concurrency (stale edit → "This item changed elsewhere, reload").
- **US-09** — As a user, I want to see each saved login in the encrypted form stored on the server so that I can verify the server cannot read it.
  *AC:* item detail has tabs **Encrypted** (first, selected on open — D-26) / **Decrypted**; Encrypted shows Base64 ciphertext + tag for URL, username, password, each with a Copy button (IV not displayed, D-25); password is masked in Decrypted tab until "Show" is clicked.
- **US-10** — As a user, I want to generate strong passwords with chosen length and character types.
  *AC:* length 8–64 (default 20); toggles for upper/lower/digits/symbols (≥1 required); uses CSPRNG with rejection sampling; one-click copy; "Use this password" when opened from the add/edit form.
- **US-11** — As a user, after I log in or create an account on a website, I want SecureVault to offer to save the password, like Chrome does.
  *AC:* the banner appears only after the page showed that the login / registration **succeeded** (D-27) — not when HTML validation blocked the submit, the page showed an error, or the server sent the form back; if success can't be confirmed within 15 s, nothing is offered. It appears within 1 s of success being confirmed, on the same tab (even after the page navigates); it shows the website URL, the username and the password masked, with [Show] (same site only) to review it; **Save** stores it encrypted; **Not now** dismisses; banner auto-hides after 30 s; nothing is stored without a click.
- **US-12** — As a user who changed a site's password, I want SecureVault to offer to update the saved one.
  *AC:* after a **verified successful** password change (or login) whose new password differs from the saved one, banner says "Update saved password?"; the saved account is found by origin + the form's current password, else its username, else the only account for that site (ambiguous → no prompt); **Update** changes that entry (URL kept, username kept unless the form changed it) and never creates a duplicate; a login with the saved password shows nothing.
- **US-13** — As a user, when I open a login page I have a saved account for, I want to fill my username and password with one click.
  *AC:* single match → a "Fill with SecureVault" chip appears in the field within 500 ms of the form appearing and one click fills it; nothing is filled before I act (proposal FR-05, D-20); only on exact origin match, top-level frame, visible + enabled fields, HTTPS or `http://localhost`; fields I already typed in are never overwritten.
- **US-14** — As a user with several accounts on one site, I want to choose which one to fill.
  *AC:* focusing the username/password field shows a chooser listing usernames only; the selected password is decrypted only after choosing.
- **US-15** — As a user whose vault is locked, I want a hint on login pages so that I know how to get autofill back.
  *AC:* small "SecureVault is locked — Unlock" pill near the field once per page; clicking opens the dashboard Unlock screen.

### Recovery
- **US-16** — As a user who forgot my Master Password, I want to recover my vault with my email and Recovery Key.
  *AC:* request emailed code → enter code + Recovery Key (checksum validated locally) → set new Master Password → vault unlocked with all items intact.
- **US-17** — As a user, I want to generate a new Recovery Key (for example if I lost the old one) while my vault is unlocked.
  *AC:* new key shown once (same rules as US-04); old key stops working immediately.

### Cookie tracker
- **US-18** — As any user (no login), I want SecureVault to automatically record which websites I visit and which cookies they set.
  *AC:* recording happens on every completed top-level page load in normal windows; restricted pages (chrome://, Web Store, extension pages, file://) are skipped; nothing is sent to the server.
- **US-19** — As a user, I want to open the popup on any site and see its cookies explained.
  *AC:* ≤ 300 ms to first render; header shows total, first-party, and third-party counts; cookies grouped by setting domain; each row shows name, purpose category badge, provider (if known), Secure/HttpOnly/SameSite, expiry ("Session" or relative + absolute date), partitioned flag; **no cookie values anywhere**.
- **US-20** — As a user, I want to know what a cookie is *for*.
  *AC:* category ∈ {Essential, Functional, Analytics, Advertising, Unknown} + provider + one-sentence description from the bundled Open Cookie Database; unknown cookies say "Unknown purpose".
- **US-21** — As a user, I want to browse the history of sites I visited with their cookie summaries.
  *AC:* list sorted by last visit, searchable; detail view per site; entries older than 30 days auto-removed; maximum 500 sites retained (oldest evicted).
- **US-22** — As a user, I want to pause tracking and clear the history at any time.
  *AC:* pause toggle in popup footer and Settings; "Clear history" with confirmation removes everything immediately.
- **US-23** — As a user, I want clear messages when there is nothing to show.
  *AC:* distinct messages for restricted page, no cookies, tracking paused, empty history, search with no results.

### Shell & settings
- **US-24** — As a user, I want an "Open Password Manager" button in the popup that takes me to the right dashboard screen for my state (welcome / unlock / home).
- **US-25** — As a user, I want to change my Master Password while unlocked (re-wraps the DEK; items untouched), sign out, choose a theme, set the idle timeout, and delete my account (requires account password; deletes all server data).

---

## 6. Success metrics

| Metric | Target | How measured |
|---|---|---|
| Autofill success on curated login pages | ≥ 95 % of the 20 pages in `apps/extension/e2e/fixtures` + 10 real sites manual list | Playwright E2E + manual checklist (Phase 4) |
| Autofill latency (form visible → fill chip shown; chip click → fields filled) | ≤ 500 ms p95 each (unlocked) | `performance.now()` instrumentation in dev build |
| Popup first render with cookie data | ≤ 300 ms p95 | dev instrumentation |
| Unlock (KDF + DEK unwrap + index build, 200 items) | ≤ 2 s on a mid-range laptop | benchmark script |
| Plaintext leakage | 0 occurrences of test usernames/passwords/URLs in DB dumps and API logs | automated "plaintext canary" test (Phase 4) |
| Cookie values persisted | 0 (no `value` key ever stored) | unit test + storage inspection test |
| Purpose coverage | ≥ 50 % of cookies on 20 popular sites get a non-Unknown label | manual measurement, recorded in final report |
| Crypto package test coverage | ≥ 90 % lines | `vitest --coverage` |
| API test coverage | ≥ 80 % lines | `vitest --coverage` |
| First-time usability | 5 of 5 testers save and autofill a login unaided in < 3 min | moderated test, week 11 |

---

## 7. Out of Scope (Non-Goals) — strict

The coding agent **must not** build any of the following. If a task seems to need one, stop and ask.

1. Mobile apps (Android/iOS) and non-Chromium browsers (Firefox, Safari). No `browser_specific_settings`.
2. Team/shared vaults, organizations, admin panels, roles, item sharing, HSM/KMS integration.
3. Passkeys/WebAuthn, TOTP/2FA generation, credit cards, addresses, secure notes, file attachments, custom fields.
4. Breach/pwned-password checks, password health reports, AI phishing detection, privacy scores/grades, threat-intel feeds.
5. Blocking, deleting, or editing cookies; ad/tracker blocking; consent-banner automation.
6. Reading, displaying, storing, or transmitting **cookie values** — under any circumstance, including debug logs.
7. Syncing visit history or cookie data to the server; analytics/telemetry of any kind.
8. Fingerprinting detection, localStorage/IndexedDB inspection, network payload inspection (webRequest is used for hostnames only, never bodies/headers).
9. Autofill inside cross-origin iframes, on HTTP pages (except localhost), or on origins that do not match exactly (no subdomain/eTLD+1 matching, no "equivalent domains").
10. Saving passwords while the vault is locked (MVP shows a locked hint instead).
11. Import/export from other password managers (CSV import/export is post-MVP).
12. "Never save for this site" lists, per-site autofill settings, keyboard shortcuts.
13. Inline unlock inside the popup (unlock happens in the dashboard).
14. Localization beyond English; RTL layouts.
15. Social login / OAuth sign-in for SecureVault accounts.
16. Publishing to the Chrome Web Store (load-unpacked is the delivery format).

---

## 8. Assumptions & constraints

- Users run desktop Chrome ≥ 120 (needed for `partitionKey` in `chrome.cookies` and `wasm-unsafe-eval`).
- The extension is used in normal (non-incognito) windows; incognito is not enabled.
- One device per user is the expected case; multiple devices work because the server is the sync point, but no live sync is built (data refreshes on unlock and after mutations).
- Email delivery uses SMTP; development uses Mailpit (local inbox UI).
- Team: 1 developer (solo), 12 weeks (see `06_Plan.md`).

## 9. Glossary

| Term | Meaning |
|---|---|
| **Account password** | Password for signing in to the SecureVault server. Hashed with bcrypt server-side. Cannot decrypt anything. |
| **Master Password** | Password that derives the KEK. Never leaves the extension. |
| **DEK** | Data Encryption Key — random 256-bit AES-GCM key that encrypts vault fields. |
| **KEK** | Key Encryption Key — derived from the Master Password (Argon2id); wraps the DEK. |
| **Recovery Key** | 128 random bits + 32-bit checksum shown once; derives the Recovery KEK (HKDF) that also wraps the DEK. |
| **Origin** | `scheme://host:port` of a URL (e.g. `https://accounts.example.com`). Autofill requires exact equality. |
| **Site** | Registrable domain (eTLD+1) computed with the Public Suffix List (e.g. `example.co.uk`). Used for cookie party classification and history keys. |
| **First-party cookie** | Cookie whose domain's registrable domain equals the visited site's registrable domain. |
| **Third-party cookie** | Any other cookie read for a domain the page contacted. |
