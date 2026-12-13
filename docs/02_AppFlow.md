# 02 — App Flow: Screens, State Machine, Routes, Actions, Errors

This document is the single source of truth for **what the user sees and what every button does**. Visual styling lives in `03_UI_Spec.md`; message/API contracts are summarized here and fully typed in `04_TRD.md` §7–§8.

---

## 1. Surfaces

| Surface | Where it runs | Entry | Auth needed |
|---|---|---|---|
| **Popup** | `popup.html` (extension action popup, 380 × 560 px) | Click toolbar icon | No |
| **Dashboard** | `dashboard.html` (extension page opened in a normal tab, hash router) | Popup button, locked hint, extension "Options" | Depends on route |
| **Content UI** | Shadow-DOM widgets injected by the content script into web pages (top frame only) | Automatic | Vault unlocked for fill/save |
| **Background** | MV3 service worker. Owns auth token, vault session, API client, cookie tracker. No UI. | Always | — |

**Rule:** Popup, Dashboard and Content UI never call the API or touch keys directly. They send typed messages to the background (`04_TRD.md` §7). The background is the only component holding the DEK.

---

## 2. Global session state machine

The background computes one `SessionState` and broadcasts `session.changed` on every transition.

```
SessionState = {
  auth:  "signed_out" | "signed_in",
  vault: "none" | "no_vault" | "locked" | "unlocked",   // "none" when signed_out
  email: string | null,
  lockReason: null | "idle" | "manual" | "browser_restart" | "signed_out"
}
```

```mermaid
stateDiagram-v2
    [*] --> SignedOut
    SignedOut --> PendingVerification: auth.register ok
    PendingVerification --> SignedIn_NoVault: auth.verifyEmail ok (hasVault=false)
    SignedOut --> SignedIn_NoVault: auth.login ok & hasVault=false
    SignedOut --> Locked: auth.login ok & hasVault=true
    SignedOut --> PendingVerification: auth.login → EMAIL_NOT_VERIFIED
    SignedIn_NoVault --> Unlocked: vault.setup ok (after Recovery Key confirmed)
    Locked --> Unlocked: vault.unlock ok / recovery.complete ok
    Unlocked --> Locked: idle timeout / vault.lock / browser restart
    Locked --> SignedOut: auth.logout / 401 from API
    Unlocked --> SignedOut: auth.logout / 401 from API / account deleted
    SignedIn_NoVault --> SignedOut: auth.logout / 401
```

Notes
- `PendingVerification` is a dashboard-only UI state (route `#/verify-email`); the background stays `signed_out` until a token exists.
- On browser restart: auth token persists (`chrome.storage.local`), DEK does not (`chrome.storage.session`) → state becomes `signed_in/locked` with `lockReason = "browser_restart"`.
- Any API `401` → background deletes the token, clears the session, sets `signed_out`.

---

## 3. Dashboard routes & guard

Hash router (`createHashRouter`). The guard runs on load and on every `session.changed`.

| Route | Screen | Allowed states | Otherwise redirect to |
|---|---|---|---|
| `#/welcome` | D1 Welcome | signed_out | state home |
| `#/register` | D2 Register | signed_out | state home |
| `#/verify-email?email=` | D3 Verify email | signed_out | state home |
| `#/login` | D4 Log in | signed_out | state home |
| `#/forgot-password` | D5 Forgot account password | signed_out | state home |
| `#/reset-password?email=` | D6 Reset account password | signed_out | state home |
| `#/setup-vault` | D7 Create Master Password | no_vault | state home |
| `#/recovery-key` | D8 Save Recovery Key (one-time) | only reachable in-memory right after D7 or D19 | `#/` |
| `#/unlock` | D9 Unlock | locked | state home |
| `#/recover-vault` | D10 Recover vault (3 steps) | locked | state home |
| `#/` | D11 Dashboard home | unlocked | per state |
| `#/passwords` | D12 All Passwords | unlocked | per state |
| `#/passwords/new` | D13 Add password | unlocked | per state |
| `#/passwords/:id` | D14 Password detail (Encrypted / Decrypted tabs) | unlocked | per state |
| `#/passwords/:id/edit` | D15 Edit password | unlocked | per state |
| `#/generator` | D16 Password generator | unlocked | per state |
| `#/recovery` | D17 Recovery settings | unlocked | per state |
| `#/settings` | D18 Settings | unlocked (locked → only Appearance/Tracking/Sign out visible) | — |
| `*` | 404 → redirect | — | state home |

**State home:** signed_out → `#/welcome`; no_vault → `#/setup-vault`; locked → `#/unlock`; unlocked → `#/`.
Redirects caused by locking show toast **"Vault locked after inactivity"** (idle) or **"Vault locked"** (manual). Requested route is kept in `?next=` and restored after unlock.

Sidebar (unlocked only): Dashboard · All Passwords · Password Generator · Recovery · Settings · [Lock now] button at bottom.

---

## 4. Popup screens

### P0 — Popup shell (always)
- **Header:** SecureVault logo · **Vault chip** (`Signed out` grey / `Locked` amber / `Unlocked` green) · **[Open Password Manager]** primary button.
  - Vault chip click and button both → `ui.openDashboard({route: stateHome})` → focuses an existing dashboard tab if open, else opens a new one; popup closes.
- **Tabs:** `This site` (default) | `History`.
- **Footer:** "Tracking: On ●" toggle → `tracking.setPaused(!paused)`; text changes to "Tracking paused" (amber).

### P1 — This site
On open: `cookies.getForActiveTab()`.

| State | Condition | UI |
|---|---|---|
| Loading | request in flight > 100 ms | 3 skeleton rows |
| Restricted | active tab URL not `http(s)` or is Chrome Web Store / extension page | Icon + "SecureVault can't read cookies on this page." + sub-text "Chrome blocks extensions on internal pages like chrome:// and the Web Store." |
| No cookies | report.total = 0 | "No cookies found for **{site}**." + "Some sites store data in other ways that cookies don't show." |
| Data | total > 0 | Summary card: site, **Total**, **First-party**, **Third-party**, category mini-bar (Essential/Functional/Analytics/Advertising/Unknown counts). Then groups: **First-party — {site}** then **Third-party — {domain}** per domain (sorted by count desc). Rows: name · category badge · provider · flags (Secure, HttpOnly, SameSite) · expiry · `Partitioned` tag. Row click expands description + path + exact expiry date. |
| Error | background threw | "Couldn't read cookies. Try reloading the page." + [Retry] |

Tracking paused does **not** hide live data; it only shows a slim amber notice "Tracking is paused — this site isn't being saved to History."

### P2 — History
On open: `history.list({query})`.
- Search input (debounce 150 ms, matches site substring).
- [Clear history] (danger-ghost) → confirm dialog "Delete all browsing history recorded by SecureVault? This can't be undone." [Cancel] [Delete] → `history.clear()` → empty state.
- Rows: site · last visit (relative) · visits count · cookie count with first/third split. Click → P3.

| State | UI |
|---|---|
| Empty (no history) | "No sites recorded yet. Browse normally and SecureVault will list the sites you visit here." |
| Empty + paused | "Tracking is paused. Turn it on to start recording sites." + [Turn on] |
| No search results | "No sites match "{query}"." |

### P3 — History detail
`history.get({site})` → same layout as P1 Data, plus "First seen", "Last visit", "Visits", "Third-party domains contacted: N". Back arrow → P2 (keeps search query).

---

## 5. Dashboard screens

All forms: submit button shows spinner + disabled while pending; field-level errors under fields; top-level errors in an inline alert above the form. Enter submits.

### D1 Welcome
Title "Passwords that fill themselves. A server that can't read them." · [Create account] → D2 · [Log in] → D4.

### D2 Register
Fields: Email, Account password (reveal toggle), Confirm password.
- Client validation: email format; password 8–64 chars and ≤ 72 UTF-8 bytes (error: "Use 8–64 characters."); passwords match.
- [Create account] → `auth.register` → success → D3 with `?email=`.
- Link "Already have an account? Log in" → D4.

### D3 Verify email
Text "We sent a 6-digit code to {email}." 6-box code input (paste fills all).
- [Verify] → `auth.verifyEmail` → success → signed in → guard → D7.
- [Resend code] disabled with countdown 60 s → `auth.resendCode({purpose:"verify_email"})` → toast "New code sent".
- Errors: `CODE_INVALID` "That code isn't right. {n} attempts left." · `CODE_EXPIRED` "This code has expired. Request a new one." · `CODE_ATTEMPTS_EXCEEDED` "Too many attempts. Request a new code."

### D4 Log in
Fields: Email, Account password. [Log in] → `auth.login`.
- Success → guard (D7 if no vault, D9 if vault exists).
- `INVALID_CREDENTIALS` → "Email or password is incorrect." (never reveal which)
- `EMAIL_NOT_VERIFIED` → background auto-requests a new code → navigate D3.
- `ACCOUNT_LOCKED` → "Too many failed attempts. Try again in {minutes} minutes."
- Link "Forgot account password?" → D5.

### D5 Forgot account password
Email field → [Send code] → `auth.requestPasswordReset` → always navigate D6 (no enumeration).

### D6 Reset account password
Code, New password, Confirm → [Reset password] → `auth.resetPassword` → toast "Password reset. Please log in." → D4.
Info box: "This resets your **account** password only. Your Master Password and saved logins are not affected."

### D7 Create Master Password
Explainer card: "Your Master Password encrypts your vault on this device. SecureVault can't see it or reset it."
Fields: Master Password (strength meter), Confirm. Rules: ≥ 12 chars; meter levels Weak/Fair/Good/Strong (`04_TRD.md` §9.6); [Create vault] enabled when ≥ 12 chars and match.
- [Create vault] → `vault.setup({masterPassword})` → shows "Creating your vault…" (KDF ~1 s) → returns `recoveryKey` → D8 (recovery key passed via in-memory router state only).
- Errors: `VAULT_EXISTS` → refresh state → D9.

### D8 Save Recovery Key (one-time)
Big monospace key `ABCD-EFGH-…`; [Copy] (toast "Copied — clipboard clears in 60 s"; the dashboard page clears it with `navigator.clipboard.writeText("")` after 60 s if it is still open — service workers have no clipboard access), [Download .txt] (file `securevault-recovery-key.txt`, includes email + date + instructions).
Checkbox "I saved my Recovery Key somewhere safe." → enables [Continue] → `#/` (from D7) or `#/recovery` (from D19).
Leaving/closing the page without confirming → `beforeunload` warning. If the user still leaves, the key is still valid (already stored wrapped) — D17 shows "Recovery Key not confirmed" warning with [Generate new key].

### D9 Unlock
Field: Master Password. [Unlock] → `vault.unlock`.
- `WRONG_MASTER_PASSWORD` → "Incorrect Master Password." (shake animation, field cleared & refocused).
- `NETWORK_ERROR` → "Can't reach the SecureVault server. Check your connection." [Retry].
- Links: "Forgot Master Password?" → D10 · "Sign out" → `auth.logout`.
- After success → `?next=` route or `#/`.

### D10 Recover vault (stepper)
1. **Email code** — [Send code to {email}] → `recovery.start` → step 2.
2. **Code + Recovery Key** — 6-digit code; Recovery Key input (auto-uppercase, auto-insert dashes, checksum validated on blur → "This Recovery Key has a typo." if checksum fails).
3. **New Master Password** — same rules as D7. [Recover vault] → `recovery.complete({code, recoveryKey, newMasterPassword})` → unlocked → toast "Vault recovered. Your new Master Password is active." → `#/`.
Errors: `CODE_*` as D3; `WRONG_RECOVERY_KEY` "This Recovery Key doesn't match your vault."; `RECOVERY_GRANT_EXPIRED` "This recovery session expired. Start again." → step 1.
Footer note: "Lost both your Master Password and Recovery Key? Your vault can't be decrypted by anyone, including us." + [Delete account and start over] → D18 delete flow.

### D11 Dashboard home
Cards: **Saved logins** (count) · **Sites with multiple accounts** (count) · **Recovery Key** (Saved ✓ / Not confirmed ⚠) · **Vault locks after** {n} min idle. Quick actions: [Add password] → D13, [Generate password] → D16. "Recently updated" list (5 items) → D14.
Empty vault: illustration + "No saved logins yet. Log in to any website and SecureVault will offer to save it, or add one manually." [Add password].

### D12 All Passwords
Toolbar: search (filters site/username, client-side, debounce 100 ms) · [Add password].
Table columns: Site (favicon letter avatar + hostname) · Username · Last updated · Actions (Copy username, Copy password, ⋯ menu: View, Edit, Delete).
- Copy password → `vault.getItem({id, reveal:true})` → clipboard → toast "Password copied — clears in 60 s".
- Delete → confirm modal "Delete login for {host} ({username})?" → `vault.delete` → toast with no undo.
States: Loading (skeleton 6 rows) · Empty vault (as D11 empty) · No search results "No logins match "{q}"".

### D13 Add password / D15 Edit password
Fields: Website URL (required; must parse as `https://` or `http://localhost[:port]`; bare domains auto-prefixed with `https://`), Username (may be empty), Password (reveal toggle, [Generate] opens D16 as modal and returns value).
Preview line: "Will autofill on **https://accounts.example.com**" (computed origin).
[Save] → `vault.create` / `vault.update` → D14. [Cancel] → back.
Errors: `VERSION_CONFLICT` (edit) → "This login was changed elsewhere." [Reload] · `DUPLICATE_ITEM` warning (same origin+username exists) → "You already saved this username for this site." [Open existing] [Save anyway].

### D14 Password detail
Header: host + origin + [Edit] + [Delete].
Tabs:
- **Encrypted (as stored on server)** (first tab, default — selected on every open, D-26): for each of URL / Username / Password → label and `Ciphertext + tag (Base64)` in a monospace wrapped block with [Copy] (the IV is not shown — D-25; it stays in the DTO/DB for decryption). Footnote: "AES-256-GCM, 96-bit IV, AAD = item ID + field name. The server stores exactly these bytes and cannot decrypt them." Data via `vault.getEncrypted({id})`.
- **Decrypted** (second tab, shown only when clicked): Website, Username [Copy], Password `••••••••` [Show] [Copy], Created, Updated.

### D16 Password generator
Live preview password (monospace, large) + strength label; [Regenerate] [Copy]. Controls: Length slider 8–64 (default 20) + number input; toggles Uppercase / Lowercase / Digits / Symbols (default all on; last enabled toggle can't be turned off). As modal (from D13/D15): extra [Use this password].
Generation happens locally in the page via `@securevault/crypto` `generatePassword()` (no secrets involved).

### D17 Recovery
Status card: "Recovery Key created {date}" · confirmed ✓ / not confirmed ⚠.
[Generate new Recovery Key] → confirm modal "Your current Recovery Key will stop working." → `recovery.regenerate` → D8 (from D19 path) → back here.
Section "Forgot Master Password?" explains the D10 flow (only usable when locked).

### D18 Settings
Sections:
1. **Appearance** — Theme: System / Light / Dark (segmented). → `settings.update({theme})`.
2. **Security** — Auto-lock after: 5 / 15 / 30 (default) / 60 min / Only when browser closes. [Lock now]. [Change Master Password] → modal (current, new, confirm) → `vault.changeMasterPassword` → toast.
3. **Cookie tracking** — Pause tracking toggle; "Delete history older than 30 days" (fixed, informational); [Clear history now].
4. **Account** — email (read-only); [Sign out] → `auth.logout` → D1; [Delete account] → modal requires account password + typing `DELETE` → `auth.deleteAccount` → server deletes all account data; extension clears `sv.auth.v1`, vault session and cache; the local cookie history is **kept** (it is device-local and not tied to the account) → D1 + toast "Account deleted".
5. **Permissions** — static explanation list of each Chrome permission (text from `04_TRD.md` §5.2).

### D19 (virtual) Regenerate flow
Not a route: D17 → D8 with `from:"regenerate"` state.

---

## 6. Content UI (in web pages)

All widgets live in a closed Shadow DOM root attached to `<securevault-ui>` at the end of `<body>`, using their own CSS (`03_UI_Spec.md` §8). They never contain passwords in the DOM except the moment of filling the page's own inputs.

### C1 Fill chip (user-initiated, D-20)
Autofill is **user-initiated** (proposal FR-05): nothing is filled on page load.
```
page load / DOM mutation (debounced 300 ms)
  └─ detectLoginForm() finds visible password field (+ username field)
      └─ send autofill.query           (background uses sender.tab.url + sender.frameId)
          ├─ {state:"locked"}   → C3 locked hint (once per page)
          ├─ {state:"none"}     → nothing
          ├─ {state:"single", accounts:[a]} → C1 chip in the field; chip click (or choosing it in C2) → autofill.fill({itemId:a.id}) → fill fields
          └─ {state:"multiple", accounts}   → C1 chip in the field; chip click or field focus → C2 chooser
```
Chip: pill inside the username (or password) field's right edge — key icon + "Fill with SecureVault"; × hides it for this page. Focusing the field also opens C2 (keyboard path) for single and multiple matches.
Fill rules: only if target fields are empty (user hasn't typed); set value via native setter, dispatch `input` + `change` (bubbling); mark filled fields with a subtle 2 px teal outline for 2 s.

### C2 Account chooser
Dropdown (max 5 visible, scroll) under the focused field: "Fill with SecureVault" header, one row per username (or "(no username)"), keyboard ↑/↓/Enter/Esc. Selecting → `autofill.fill({itemId})`. Dismissed on Esc, outside click, or blur > 200 ms.

### C3 Locked hint
Pill anchored to the right edge inside the password field: lock icon + "Unlock SecureVault". Click → `ui.openDashboard({route:"/unlock"})`. Shown once per page load; × closes it.

### C4 Save / Update banner
Fixed top-right card (360 px), appears only for a **verified** prompt — after the page showed that the login / registration / password change succeeded (D-27; see capture sequence).
- Save: "Save password for **{host}**?" then the website URL (origin + path), the username, and the password masked `••••••••` with [Show] / [Hide] (only when the page is on the origin the password was typed on; [Show] fetches it via `capture.reveal`). [Save] [Not now].
- Update: "Update saved password for **{username}** on **{host}**?" [Update] [Not now].
- Actions → `capture.decision({action:"save"|"update"|"dismiss"})`; success → banner shows "Saved ✓" for 1.5 s then closes.
- Auto-dismiss after 30 s; pending capture expires in background after 120 s; an **unverified** capture expires after 15 s.
- If vault locked at submit time → no capture is stored; C3-style toast "SecureVault is locked — this password wasn't saved." (once).

### Capture sequence (D-27: offered only after verified success)
```
user submits a login / signup / password-change form (submit event OR click on submit-like button OR Enter in password field)
  └─ HTML validation fails (form.checkValidity()) → nothing (the browser didn't submit)
  └─ content script reads form kind (login | signup | change), username, new password (+ current password on change forms)
      └─ capture.submitted({username, password, formKind, currentPassword?})   // origin taken from sender, not payload
          └─ background: vault unlocked? find the saved account for that origin
              (login/signup: by username · change: by current password → username → the only account; ambiguous → none)
              ├─ found, same password → none (ordinary login: nothing shown)
              ├─ found, different password → pending "update" (target item id kept), UNVERIFIED
              └─ not found → pending "save", UNVERIFIED
same page: watch the DOM (≤ 12 s)                 page navigates: new content script → capture.getPending()
  ├─ new error message / aria-invalid → failure        └─ unverified → assess the new page:
  ├─ success message (500 ms steady) → success             ├─ error message / error title → failure
  ├─ form gone (1.5 s steady) → success                    ├─ same kind of form shown again → failure
  └─ nothing → unknown                                     └─ otherwise (form gone / success message) → success
      └─ capture.outcome({outcome}) → background: success → verified prompt → C4 banner; failure/unknown → dropped
```

---

## 7. Background event flows (no UI)

| Trigger | Handler | Result |
|---|---|---|
| `runtime.onStartup` / `onInstalled` | init | read settings; vault locked (session storage empty); create alarms `sv-idle` (1 min), `sv-history-prune` (24 h) |
| `webNavigation.onCommitted` (frameId 0, http/https) | cookie-tracker | reset `tabDomains[tabId]` to {site, origin, domains:∅}, start visit |
| `webRequest.onCompleted` (all URLs, observation only) | cookie-tracker | add request hostname to `tabDomains[tabId]` if tabId ≥ 0 |
| `webNavigation.onCompleted` (frameId 0) | cookie-tracker | debounce 2 s → snapshot cookies → upsert history (skip if paused) |
| `tabs.onRemoved` | cookie-tracker, capture | delete `tabDomains[tabId]`, pending capture |
| alarm `sv-idle` | vault-session | if unlocked and idle > timeout → lock(`idle`) |
| alarm `sv-history-prune` | history-store | delete sites with lastVisitAt < now − 30 d |
| any vault/autofill message | vault-session | update `lastActivityAt` |

---

## 8. Error & empty-state catalogue

Error codes come from the API (`04_TRD.md` §8.3) or the background. UI copy is fixed here.

| Code | Where | User message |
|---|---|---|
| `NETWORK_ERROR` | any API call | "Can't reach the SecureVault server. Check your connection and try again." |
| `UNAUTHORIZED` | any | (silent) sign out → D4 with toast "Your session ended. Please log in again." |
| `RATE_LIMITED` | auth | "Too many attempts. Try again in a minute." |
| `VALIDATION_ERROR` | forms | field-level message from `details` |
| `INVALID_CREDENTIALS` | D4 | "Email or password is incorrect." |
| `EMAIL_NOT_VERIFIED` | D4 | (redirect to D3) |
| `ACCOUNT_LOCKED` | D4 | "Too many failed attempts. Try again in {m} minutes." |
| `CODE_INVALID` / `CODE_EXPIRED` / `CODE_ATTEMPTS_EXCEEDED` | D3/D6/D10 | see D3 |
| `WRONG_MASTER_PASSWORD` | D9, change MP | "Incorrect Master Password." |
| `WRONG_RECOVERY_KEY` | D10 | "This Recovery Key doesn't match your vault." |
| `RECOVERY_KEY_TYPO` | D10 | "This Recovery Key has a typo." |
| `RECOVERY_GRANT_EXPIRED` | D10 | "This recovery session expired. Start again." |
| `VAULT_LOCKED` | dashboard action raced with lock | (redirect to D9, toast "Vault locked") |
| `VAULT_EXISTS` | D7 | (redirect to D9) |
| `VERSION_CONFLICT` | D15 | "This login was changed elsewhere." [Reload] |
| `ITEM_NOT_FOUND` | D14/D15 | "This login no longer exists." → D12 |
| `DECRYPT_FAILED` | list/detail | row shows "⚠ Can't decrypt this item" (item kept; [Delete] offered) |
| `ORIGIN_MISMATCH` | autofill.fill | (silent, logged in dev only) — nothing filled |
| `INTERNAL_ERROR` | any | "Something went wrong. Please try again." |

Empty states are listed per screen above (P1, P2, D11, D12).

---

## 9. Navigation map (summary)

```
Popup ──[Open Password Manager]──► Dashboard (state home)
Popup ──[Vault chip]─────────────► Dashboard (state home)
Locked hint (C3) ────────────────► Dashboard #/unlock
D1 ─► D2 ─► D3 ─► D7 ─► D8 ─► D11
D1 ─► D4 ─► (D7 | D9 | D3)
D4 ─► D5 ─► D6 ─► D4
D9 ─► D10 ─► D11
D11 ⇄ D12 ⇄ D13/D14/D15 ; D16 ; D17 ─► D8 ; D18
```
