# 03 — UI Specification & Design System

Visual language: **clean, neutral SaaS** — white surfaces, generous spacing, navy primary, teal accent, simple cards (matches the proposal). Every value here is final; do not invent new colors, sizes, or radii. If something is missing, add it **here first**, then use it.

Implementation: tokens are CSS custom properties in `apps/extension/src/ui/theme/tokens.css`, mapped into Tailwind v4 via `@theme inline` in `apps/extension/src/ui/theme/tailwind.css`. Components use Tailwind utilities that reference tokens (e.g. `bg-surface`, `text-muted`) — **never raw hex in components**.

---

## 1. Color tokens

All text/background pairs below were checked for WCAG 2.2 AA (≥ 4.5:1 for body text, ≥ 3:1 for large text and UI borders that convey state).

### 1.1 Light theme (`:root`, `[data-theme="light"]`)

| Token | Hex | Use | Contrast note |
|---|---|---|---|
| `--color-bg` | `#FFFFFF` | page background | — |
| `--color-surface` | `#F8FAFC` | cards, sidebar, popup body | — |
| `--color-surface-2` | `#F1F5F9` | table header, hover rows, code blocks | — |
| `--color-surface-raised` | `#FFFFFF` | modals, dropdowns, banners | — |
| `--color-border` | `#E2E8F0` | dividers, card borders | decorative |
| `--color-border-strong` | `#CBD5E1` | input borders | — |
| `--color-text` | `#0F172A` | primary text | 17.9:1 on bg |
| `--color-text-muted` | `#475569` | secondary text | 7.6:1 |
| `--color-text-subtle` | `#64748B` | captions, placeholders, timestamps | 4.8:1 bg / 4.55:1 surface |
| `--color-primary` | `#1E3A8A` | primary buttons, active nav, focus | white text 10.4:1 |
| `--color-primary-hover` | `#1E40AF` | primary hover | white 8.7:1 |
| `--color-primary-active` | `#1E3A8A` + `filter: brightness(0.92)` | pressed | — |
| `--color-primary-soft` | `#DBEAFE` | selected row, active nav background | — |
| `--color-link` | `#1D4ED8` | text links | 6.7:1 |
| `--color-accent` | `#0F766E` | teal accent: unlocked state, autofill outline, brand mark | 5.5:1 / white text 5.5:1 |
| `--color-accent-soft` | `#CCFBF1` | accent backgrounds | — |
| `--color-success` | `#15803D` | success text/icons | 5.0:1 |
| `--color-success-soft` | `#DCFCE7` | success alert bg | success on it 4.6:1 |
| `--color-warning` | `#B45309` | warnings, "Locked", "Tracking paused" | 5.0:1 |
| `--color-warning-soft` | `#FEF3C7` | warning alert bg | 4.5:1 |
| `--color-danger` | `#B91C1C` | destructive buttons, errors | white text 6.5:1 |
| `--color-danger-hover` | `#991B1B` | danger hover | — |
| `--color-danger-soft` | `#FEE2E2` | error alert bg | 5.3:1 |
| `--color-info` | `#0369A1` | info text/icons | 5.9:1 |
| `--color-info-soft` | `#E0F2FE` | info alert bg | — |
| `--color-focus-ring` | `#0F766E` | focus outline | 3:1+ vs all surfaces |
| `--color-overlay` | `rgba(15, 23, 42, 0.45)` | modal scrim | — |

**Cookie category tokens (light)** — text on soft background, both ≥ 4.5:1:

| Category | `--cat-*-fg` | `--cat-*-bg` |
|---|---|---|
| essential | `#0F766E` | `#CCFBF1` |
| functional | `#1D4ED8` | `#DBEAFE` |
| analytics | `#6D28D9` | `#EDE9FE` |
| advertising | `#C2410C` | `#FFEDD5` |
| unknown | `#475569` | `#F1F5F9` |

**Implementation names (TRD §16 D-17):** category tokens are declared as `--color-cat-{name}-fg` / `--color-cat-{name}-bg` (Tailwind's `--color-*` namespace, so `text-cat-essential-fg` / `bg-cat-essential-bg` exist); values unchanged. DESIGN.md's `on-primary` / `on-accent` / `on-danger` exist as `--color-on-*`, and `--color-danger-button` holds the danger **button** background (light = `--color-danger`, dark `#DC2626`, §1.2). Shadows are `--shadow-*: var(--elevation-*)` so the dark values in §4 apply.

**Party tokens:** first-party uses `--color-accent` / `--color-accent-soft`; third-party uses `--cat-advertising-fg` / `--cat-advertising-bg`.

### 1.2 Dark theme (`[data-theme="dark"]`)

| Token | Hex |
|---|---|
| `--color-bg` | `#0B1120` |
| `--color-surface` | `#111827` |
| `--color-surface-2` | `#1E293B` |
| `--color-surface-raised` | `#1E293B` |
| `--color-border` | `#1F2937` |
| `--color-border-strong` | `#334155` |
| `--color-text` | `#F1F5F9` |
| `--color-text-muted` | `#CBD5E1` |
| `--color-text-subtle` | `#94A3B8` |
| `--color-primary` | `#2563EB` (button bg; white text 5.2:1) |
| `--color-primary-hover` | `#1D4ED8` |
| `--color-primary-soft` | `#1E3A8A` |
| `--color-link` | `#93C5FD` |
| `--color-accent` | `#2DD4BF` (as text/icon; on accent bg use `#0B1120` text, 10.1:1) |
| `--color-accent-soft` | `#134E4A` |
| `--color-success` | `#4ADE80` · soft `#14532D` |
| `--color-warning` | `#FBBF24` · soft `#78350F` |
| `--color-danger` | `#F87171` (text) · button bg `#DC2626` (white 4.8:1) · hover `#B91C1C` · soft `#7F1D1D` |
| `--color-info` | `#38BDF8` · soft `#0C4A6E` |
| `--color-focus-ring` | `#2DD4BF` |
| `--color-overlay` | `rgba(0, 0, 0, 0.6)` |

Category tokens (dark): essential `#5EEAD4`/`#134E4A` · functional `#BFDBFE`/`#1E3A8A` · analytics `#DDD6FE`/`#4C1D95` · advertising `#FED7AA`/`#7C2D12` · unknown `#CBD5E1`/`#334155`.

### 1.3 Theme rules
1. Setting `theme ∈ {"system","light","dark"}` (default `"system"`), stored in `chrome.storage.local` (`sv.settings.v1`).
2. `system` → follow `prefers-color-scheme` and react to its `change` event live.
3. Apply by setting `document.documentElement.dataset.theme = "light" | "dark"` **before first paint**: a tiny **external** script `public/theme-boot.js`, loaded with a plain (non-module, non-deferred) `<script src="/theme-boot.js">` in the `<head>` of `popup/index.html` and `dashboard/index.html`, reads the cached value from `localStorage['sv.theme']` (falling back to `prefers-color-scheme`); the React app then confirms from storage. **Inline scripts are not allowed** — the MV3 CSP (`script-src 'self'`, TRD §5.1) blocks them.
4. Popup, dashboard, and content UI share tokens. Content UI follows `prefers-color-scheme` only (it can't read settings synchronously) — acceptable.
5. Never use pure black `#000` or pure white text on pure black.
6. Shadows are lighter in dark mode (see §4) and borders do more of the separation work.

---

## 2. Typography

Font stacks (no web fonts bundled — keeps the extension small and CSP-simple):
- `--font-sans`: `ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif`
- `--font-mono`: `ui-monospace, "SFMono-Regular", "JetBrains Mono", Menlo, Consolas, "Liberation Mono", monospace`

Scale (rem based on 16 px root; popup root font-size is **14 px** via `html { font-size: 87.5% }` so the same classes shrink proportionally):

| Token | Size / line-height | Weight | Use |
|---|---|---|---|
| `text-display` | 30 px / 36 px | 700 | D1 welcome headline only |
| `text-h1` | 24 px / 32 px | 650 | page titles |
| `text-h2` | 20 px / 28 px | 600 | section titles, modal titles |
| `text-h3` | 16 px / 24 px | 600 | card titles |
| `text-body` | 14 px / 20 px | 400 | default body (dashboard) |
| `text-body-strong` | 14 px / 20 px | 600 | labels, table emphasis |
| `text-small` | 13 px / 18 px | 400 | helper text, table secondary |
| `text-caption` | 12 px / 16 px | 500 | badges, timestamps, chip text |
| `text-mono` | 13 px / 20 px, `--font-mono` | 400 | ciphertext, IVs, Recovery Key, generated password |
| `text-mono-lg` | 20 px / 28 px, `--font-mono`, letter-spacing 0.04em | 500 | Recovery Key display, generator preview |

Rules: UI copy is copied **verbatim** from `02_AppFlow.md` (including its capitalization, e.g. "Open Password Manager"); any new copy uses sentence case. Numbers in tables use `font-variant-numeric: tabular-nums`. Ciphertext blocks use `overflow-wrap: anywhere`.

---

## 3. Spacing, sizing, layout

**Base unit 4 px.** Allowed spacing tokens: `0, 1 (4), 2 (8), 3 (12), 4 (16), 5 (20), 6 (24), 8 (32), 10 (40), 12 (48), 16 (64)` → Tailwind default spacing scale already matches (`p-4` = 16 px). No arbitrary values (`p-[13px]` is forbidden).

| Rule | Value |
|---|---|
| Control height | sm 32 px · md 40 px (default) · lg 48 px |
| Input horizontal padding | 12 px |
| Button horizontal padding | sm 12 px · md 16 px · lg 20 px |
| Card padding | 16 px (popup) · 24 px (dashboard) |
| Gap between form fields | 16 px |
| Gap between sections | 32 px |
| Icon size | 16 px inline · 20 px in buttons/nav · 24 px empty-state hero 48 px |
| Popup | width 380 px, height 560 px fixed; header 56 px; tabs 40 px; footer 40 px; body scrolls |
| Dashboard | sidebar 240 px fixed; content `max-width: 1040px`, padding 32 px; top bar 64 px; ≥ 1024 px wide assumed, sidebar collapses to icons (64 px) below 900 px |
| Auth screens (D1–D10) | centered card `max-width: 440px`, padding 32 px |
| Table row height | 52 px |
| Content-script banner | width 360 px, top/right 16 px, z-index `2147483647` |

---

## 4. Radius, borders, elevation, motion

| Token | Value |
|---|---|
| `--radius-sm` | 6 px (inputs, buttons, badges-square) |
| `--radius-md` | 10 px (cards, dropdowns, banners) |
| `--radius-lg` | 14 px (modals) |
| `--radius-full` | 9999 px (chips, pills, avatars, toggles) |
| Border width | 1 px default; 2 px for focus ring & selected states |
| `--shadow-sm` light | `0 1px 2px rgba(15,23,42,0.06)` · dark `0 1px 2px rgba(0,0,0,0.4)` |
| `--shadow-md` light | `0 4px 12px rgba(15,23,42,0.08)` · dark `0 4px 12px rgba(0,0,0,0.5)` |
| `--shadow-lg` light | `0 12px 32px rgba(15,23,42,0.12)` · dark `0 12px 32px rgba(0,0,0,0.6)` |
| `--duration-fast` | 120 ms (hover, press) |
| `--duration-base` | 200 ms (dropdowns, tabs, toasts) |
| `--duration-slow` | 300 ms (modals, banner enter) |
| `--ease-standard` | `cubic-bezier(0.2, 0, 0, 1)` |

`prefers-reduced-motion: reduce` → all durations 0 ms except opacity fades (≤ 120 ms); the D9 "shake" is replaced by a red border flash.

Focus: every interactive element shows `outline: 2px solid var(--color-focus-ring); outline-offset: 2px` on `:focus-visible` only. Never remove outlines without this replacement.

---

## 5. Iconography & brand

- Icon set: **lucide-react** only (outline, 1.75 stroke). Key icons: `ShieldCheck` (brand/unlocked), `Lock`, `LockOpen`, `Cookie`, `History`, `KeyRound`, `Wand2` (generator), `Settings`, `Copy`, `Eye`/`EyeOff`, `Trash2`, `Pencil`, `Search`, `RefreshCw`, `TriangleAlert`, `Info`, `Check`, `X`, `Globe`, `ExternalLink`.
- Brand mark: `ShieldCheck` in `--color-accent` + wordmark "SecureVault" (`text-h3`, weight 650, `--color-text`).
- Extension toolbar icon: teal shield on transparent, sizes 16/32/48/128 PNG in `apps/extension/public/icon/`. Badge text: none (no counters in toolbar).
- Site avatar (no favicon fetching — privacy): 28 px rounded-sm square, first letter of the host uppercase, background color = hash(host) → one of 6 tints from category bgs.

---

## 6. Core components & states

Every component lives in `apps/extension/src/ui/components/` and exports typed props. States listed are **all required**.

### 6.1 Button
Variants: `primary` (bg primary, white text) · `secondary` (bg surface-raised, 1 px border-strong, text) · `ghost` (transparent, text-muted → text on hover) · `danger` (bg danger, white) · `danger-ghost` (transparent, danger text) · `accent` (light: bg accent + white; dark: bg accent + `#0B1120`).
Sizes sm/md/lg (§3). Optional `iconLeft`, `iconRight`, `fullWidth`.

| State | Visual |
|---|---|
| default | as variant |
| hover | primary → `--color-primary-hover`; secondary → bg surface-2; ghost → bg surface-2 |
| active | `filter: brightness(0.92)`; translateY(0) (no movement) |
| focus-visible | focus ring §4 |
| disabled | opacity 0.5, `cursor: not-allowed`, no hover change, `aria-disabled` |
| loading | label kept for width, replaced visually by 16 px spinner; `aria-busy="true"`; clicks ignored |

### 6.2 Text input / Password input / Code input
- Height 40 px, radius-sm, 1 px `--color-border-strong`, bg `--color-bg`, placeholder `--color-text-subtle`.
- Label above (`text-body-strong`, 6 px gap), helper/error text below (`text-small`).
- States: default · hover (border `--color-text-subtle`) · focus (border `--color-primary` + focus ring) · error (border + text `--color-danger`, `aria-invalid`, error icon) · disabled (bg surface-2, text-subtle) · read-only (bg surface-2, no border change).
- **Password input:** trailing icon button Eye/EyeOff (`aria-label="Show password"/"Hide password"`), `autocomplete="new-password"` on create forms, `"current-password"` on unlock/login; `spellcheck=false`.
- **Code input (6 digits):** 6 boxes 44×48 px, gap 8 px, `inputmode="numeric"`, auto-advance, backspace goes back, paste of 6 digits fills all.
- **Recovery Key input:** monospace, auto-uppercase, auto-dash every 4 chars, max 39 chars incl. dashes.
- **Search input:** leading `Search` icon, clear (×) button when non-empty.

### 6.3 Strength meter
4 segments (4 px tall, radius-full, gap 4 px) + label. Weak = 1 seg danger · Fair = 2 seg warning · Good = 3 seg info · Strong = 4 seg success. Rules in `04_TRD.md` §9.6.

### 6.4 Toggle / Checkbox / Segmented control
- Toggle 36×20 px track, radius-full; off: border-strong; on: accent. Label on the right. States: hover, focus-visible, disabled.
- Checkbox 16 px, radius 4 px, checked bg primary + white check.
- Segmented control (Theme, auto-lock): surface-2 track, selected segment surface-raised + shadow-sm.

### 6.5 Card
bg surface (popup) / surface-raised with 1 px border (dashboard), radius-md, padding per §3. Interactive cards: hover bg surface-2, focus ring, `role="button"` or wrapping `<a>`.

### 6.6 Badge / Chip
- Category badge: `text-caption`, height 20 px, padding 0 8 px, radius-full, colors from category tokens. Text: "Essential", "Functional", "Analytics", "Advertising", "Unknown".
- Party badge: "1st party" (accent) / "3rd party" (advertising tones).
- Flag chips (Secure, HttpOnly, SameSite=Lax/Strict/None, Partitioned): outline style, 1 px border, text-muted; **missing Secure on SameSite=None** shows warning tone.
- Vault chip (popup header): Signed out (unknown tones) · Locked (warning-soft bg, warning text, `Lock` icon) · Unlocked (accent-soft bg, accent text, `ShieldCheck`).

### 6.7 Table (D12)
Header row surface-2, `text-caption` uppercase-free, muted. Rows 52 px, bottom border, hover surface-2, selected primary-soft. Row actions appear always (not only on hover) for keyboard users. Loading: 6 skeleton rows (shimmer disabled for reduced motion).

### 6.8 Tabs
Underline tabs: text-muted; active → text + 2 px primary underline; height 40 px. Keyboard: ←/→ moves, Home/End. `role="tablist"`.

### 6.9 Modal / Confirm dialog
Overlay `--color-overlay`; panel radius-lg, max-width 480 px, padding 24 px, shadow-lg. Title h2, body, footer right-aligned [Cancel (secondary)] [Confirm (primary or danger)]. Focus trapped; Esc closes (except while loading); initial focus on the least destructive button.

### 6.10 Toast
Bottom-right (dashboard) / bottom-center (popup), max 2 stacked, 4 s auto-dismiss (errors 6 s), radius-md, shadow-md, icon + text + optional action. `role="status"` (`role="alert"` for errors).

### 6.11 Alert (inline)
Variants info/success/warning/danger using soft bg + colored left icon; radius-md; padding 12 px 16 px.

### 6.12 Empty state
Centered: 48 px lucide icon in text-subtle, title (h3), one-sentence description (muted), optional primary action. Copy is defined in `02_AppFlow.md`.

### 6.13 Skeleton
bg surface-2, radius-sm, pulse animation 1.2 s (static under reduced motion).

### 6.14 Cipher block (D14 Encrypted tab)
Label (`text-caption`, muted) + bordered box surface-2, radius-sm, padding 12 px, `text-mono`, `overflow-wrap:anywhere`, max-height 120 px with scroll, Copy icon button top-right.

### 6.15 Cookie row (P1/P3)
Height 44 px collapsed: left — cookie name (`text-body-strong`, sans font, truncated with ellipsis at 1 line + full name in `title`) + provider (`text-small` muted); right — category badge + expiry (`text-caption`). Expanded: description, path, flags chips, exact expiry `YYYY-MM-DD HH:mm`. Chevron rotates 180° (duration-base).

### 6.16 Sidebar nav item
Height 40 px, radius-sm, icon 20 + label; default text-muted; hover surface-2; active primary-soft bg + primary text (light) / link text (dark); focus ring.

---

## 7. Screen layout notes

- **Popup:** header (logo left, chip + [Open Password Manager] sm primary right) → tabs → scroll body (padding 12 px) → footer (tracking toggle left, version caption right).
- **Dashboard (unlocked):** sidebar (brand top, nav, [Lock now] ghost bottom, email caption) + top bar (page title left, primary action right) + content.
- **Auth screens:** centered card on `--color-surface` background, brand mark above card, small footer "Your vault is encrypted on this device."

---

## 8. Content-script UI (inside web pages)

- Rendered in a **closed Shadow DOM** with WXT `createShadowRootUi`; styles are a self-contained CSS file (`apps/extension/src/content/ui/content.css`) that **re-declares** the needed tokens on `:host` (light + dark via `@media (prefers-color-scheme: dark)`), resets `all: initial` on the root, and uses `--font-sans`.
- Never inherit page fonts/colors; never use page-dependent `rem` — use `px`.
- **Save banner (C4):** 360 px card, surface-raised, radius-md, shadow-lg, 1 px border; brand mark + title (`15px/22px 600`), website URL line (`12px/16px`, text-subtle, ellipsis + full URL in `title`), username line, masked password `••••••••` with a [Show]/[Hide] text button on its right (24 px tall, `Eye`/`EyeOff` 14 px + 12 px label, text-muted, hover surface-2; `aria-pressed`, label "Show password"/"Hide password"; busy while fetching; same origin only — D-27; a revealed password wraps in `--font-mono`), buttons md: [Save]/[Update] primary + [Not now] ghost; close ×. Identifiers carry `translate="no"`. Enter animation: fade + translateY(-8 px) 300 ms.
- **Chooser (C2):** width = max(field width, 260 px), anchored 4 px below field, radius-md, shadow-md, rows 40 px with key icon + username; hover/active surface-2 plus a 1 px inset `--color-accent` ring on the active row (dark `surface-2` equals `surface-raised`, so the tint alone is invisible; D-21); header row caption "Fill with SecureVault".
- **Fill chip (C1, D-20):** pill 24 px tall inside the username (else password) field's right edge (positioned like the locked hint), accent-soft bg, accent text, `KeyRound` 14 px + text 12 px "Fill with SecureVault", × button; `role="button"` with an accessible name; click fills (single match) or opens the chooser (several).
- **Locked hint (C3):** pill 24 px tall inside field's right edge (positioned with `getBoundingClientRect`, repositioned on scroll/resize via rAF), warning-soft bg, `Lock` 14 px, text 12 px "Unlock SecureVault", × button.
- **Fill highlight:** 2 px `--color-accent` outline on filled inputs for 2 s (applied via inline style on the page's input, restored afterwards).

---

## 9. Accessibility checklist (applies to every screen)

1. All interactive elements reachable by keyboard in logical order; no positive `tabindex`.
2. Visible focus (§4).
3. Every input has a `<label>`; icon-only buttons have `aria-label`.
4. Errors linked with `aria-describedby`; form submit failure moves focus to the first invalid field.
5. Color is never the only signal (badges have text, chips have icons/text).
6. Live regions: toasts (`role=status/alert`), async loading (`aria-busy`).
7. Target size ≥ 24 × 24 px (WCAG 2.2 2.5.8).
8. Content UI widgets: `role="dialog"` (banner, `aria-live="polite"`), `role="listbox"` + `role="option"` (chooser).
