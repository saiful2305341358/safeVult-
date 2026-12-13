---
version: alpha
name: SecureVault
description: "A calm, trustworthy product UI for a password manager and cookie privacy tracker: white and slate-50 surfaces, slate-900 text, a deep navy primary (#1E3A8A) for actions and focus, and a teal accent (#0F766E) reserved for the brand mark, the 'unlocked' state, and autofill highlights. Dense but airy tool UI (Operate mode) in a 380×560 popup and a sidebar dashboard. System sans for UI, monospace for ciphertext and keys. Light and dark themes share one token set."

colors:
  bg: "#FFFFFF"
  surface: "#F8FAFC"
  surface-2: "#F1F5F9"
  surface-raised: "#FFFFFF"
  border: "#E2E8F0"
  border-strong: "#CBD5E1"
  text: "#0F172A"
  text-muted: "#475569"
  text-subtle: "#64748B"
  primary: "#1E3A8A"
  on-primary: "#FFFFFF"
  primary-hover: "#1E40AF"
  primary-soft: "#DBEAFE"
  link: "#1D4ED8"
  accent: "#0F766E"
  on-accent: "#FFFFFF"
  accent-soft: "#CCFBF1"
  success: "#15803D"
  success-soft: "#DCFCE7"
  warning: "#B45309"
  warning-soft: "#FEF3C7"
  danger: "#B91C1C"
  on-danger: "#FFFFFF"
  danger-hover: "#991B1B"
  danger-soft: "#FEE2E2"
  info: "#0369A1"
  info-soft: "#E0F2FE"
  focus-ring: "#0F766E"
  cat-essential-fg: "#0F766E"
  cat-essential-bg: "#CCFBF1"
  cat-functional-fg: "#1D4ED8"
  cat-functional-bg: "#DBEAFE"
  cat-analytics-fg: "#6D28D9"
  cat-analytics-bg: "#EDE9FE"
  cat-advertising-fg: "#C2410C"
  cat-advertising-bg: "#FFEDD5"
  cat-unknown-fg: "#475569"
  cat-unknown-bg: "#F1F5F9"
  dark-bg: "#0B1120"
  dark-surface: "#111827"
  dark-surface-2: "#1E293B"
  dark-surface-raised: "#1E293B"
  dark-border: "#1F2937"
  dark-border-strong: "#334155"
  dark-text: "#F1F5F9"
  dark-text-muted: "#CBD5E1"
  dark-text-subtle: "#94A3B8"
  dark-primary: "#2563EB"
  dark-primary-hover: "#1D4ED8"
  dark-primary-soft: "#1E3A8A"
  dark-link: "#93C5FD"
  dark-accent: "#2DD4BF"
  dark-on-accent: "#0B1120"
  dark-accent-soft: "#134E4A"
  dark-success: "#4ADE80"
  dark-warning: "#FBBF24"
  dark-danger: "#F87171"
  dark-danger-button: "#DC2626"
  dark-info: "#38BDF8"
  dark-focus-ring: "#2DD4BF"

typography:
  display:
    fontFamily: system-ui
    fontSize: 30px
    fontWeight: 700
    lineHeight: 36px
  h1:
    fontFamily: system-ui
    fontSize: 24px
    fontWeight: 650
    lineHeight: 32px
  h2:
    fontFamily: system-ui
    fontSize: 20px
    fontWeight: 600
    lineHeight: 28px
  h3:
    fontFamily: system-ui
    fontSize: 16px
    fontWeight: 600
    lineHeight: 24px
  body:
    fontFamily: system-ui
    fontSize: 14px
    fontWeight: 400
    lineHeight: 20px
  body-strong:
    fontFamily: system-ui
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
  small:
    fontFamily: system-ui
    fontSize: 13px
    fontWeight: 400
    lineHeight: 18px
  caption:
    fontFamily: system-ui
    fontSize: 12px
    fontWeight: 500
    lineHeight: 16px
  button:
    fontFamily: system-ui
    fontSize: 14px
    fontWeight: 600
    lineHeight: 20px
  mono:
    fontFamily: ui-monospace
    fontSize: 13px
    fontWeight: 400
    lineHeight: 20px
  mono-lg:
    fontFamily: ui-monospace
    fontSize: 20px
    fontWeight: 500
    lineHeight: 28px
    letterSpacing: 0.04em

rounded:
  sm: 6px
  md: 10px
  lg: 14px
  full: 9999px

spacing:
  "1": 4px
  "2": 8px
  "3": 12px
  "4": 16px
  "5": 20px
  "6": 24px
  "8": 32px
  "10": 40px
  "12": 48px
  "16": 64px

components:
  button-primary:
    backgroundColor: "{colors.primary}"
    textColor: "{colors.on-primary}"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
    padding: 0 16px
    height: 40px
  button-primary-hover:
    backgroundColor: "{colors.primary-hover}"
    textColor: "{colors.on-primary}"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
  button-secondary:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.text}"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
    padding: 0 16px
    height: 40px
  button-ghost:
    backgroundColor: transparent
    textColor: "{colors.text-muted}"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
    padding: 0 16px
    height: 40px
  button-danger:
    backgroundColor: "{colors.danger}"
    textColor: "{colors.on-danger}"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
    padding: 0 16px
    height: 40px
  button-accent:
    backgroundColor: "{colors.accent}"
    textColor: "{colors.on-accent}"
    typography: "{typography.button}"
    rounded: "{rounded.sm}"
    padding: 0 16px
    height: 40px
  input:
    backgroundColor: "{colors.bg}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: 0 12px
    height: 40px
  card:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: 24px
  card-popup:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: 16px
  modal:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.lg}"
    padding: 24px
  badge-category:
    backgroundColor: "{colors.cat-unknown-bg}"
    textColor: "{colors.cat-unknown-fg}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    padding: 0 8px
    height: 20px
  chip-vault-unlocked:
    backgroundColor: "{colors.accent-soft}"
    textColor: "{colors.accent}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    padding: 0 8px
  chip-vault-locked:
    backgroundColor: "{colors.warning-soft}"
    textColor: "{colors.warning}"
    typography: "{typography.caption}"
    rounded: "{rounded.full}"
    padding: 0 8px
  cipher-block:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.text}"
    typography: "{typography.mono}"
    rounded: "{rounded.sm}"
    padding: 12px
  nav-item-active:
    backgroundColor: "{colors.primary-soft}"
    textColor: "{colors.primary}"
    typography: "{typography.body-strong}"
    rounded: "{rounded.sm}"
    height: 40px
  save-banner:
    backgroundColor: "{colors.surface-raised}"
    textColor: "{colors.text}"
    typography: "{typography.body}"
    rounded: "{rounded.md}"
    padding: 16px
    width: 360px
---

> **Source of truth:** this file is the agent-readable form of [`docs/03_UI_Spec.md`](docs/03_UI_Spec.md). Every value here is copied from it. If they ever disagree, `docs/03_UI_Spec.md` wins — fix both in the same change and log it in `docs/04_TRD.md` §16.

## Overview

SecureVault is a **product UI, not a marketing site** (Impeccable mode: *Operate*). Users come to complete a task — check a site's cookies, save or fill a password, unlock the vault — and leave. The visual job is **trust and clarity**: quiet neutral surfaces, one confident navy for actions, one teal accent that means "safe / unlocked / filled by SecureVault".

Three surfaces share this system:
- **Popup** (380 × 560 px, root font 14 px): header with vault chip + "Open Password Manager", tabs, scrolling cookie list, footer tracking toggle.
- **Dashboard** (extension page in a tab): 240 px sidebar + content `max-width: 1040px`; centered 440 px card for auth screens.
- **In-page widgets** (closed Shadow DOM): save/update banner, account chooser, locked hint — self-contained CSS using the same tokens in px.

**Key characteristics**
- Light theme by default via `prefers-color-scheme`; dark theme uses the `dark-*` tokens (navy becomes `#2563EB`, teal becomes `#2DD4BF`).
- Navy `{colors.primary}` = primary actions, active nav, selected rows. Teal `{colors.accent}` = brand mark, unlocked state, focus ring, autofill outline.
- Cookie categories get their own five muted badge pairs — color is never the only signal (badges always carry text).
- Ciphertext, IVs, Recovery Keys and generated passwords are shown in monospace blocks — showing the encrypted data is a feature, so these blocks are tidy, wrapped and copyable.
- No gradients, no glassmorphism, no illustrations beyond lucide icons, no web fonts, no images fetched from the network.

## Colors

All text/background pairs meet WCAG 2.2 AA (≥ 4.5:1); ratios are listed in `docs/03_UI_Spec.md` §1.

### Brand & Accent
- **Navy** ({colors.primary}): primary buttons, active nav, focus of primary inputs. Hover {colors.primary-hover}; soft {colors.primary-soft} for selected rows/active nav background.
- **Teal** ({colors.accent}): brand shield, "Unlocked" chip, autofill highlight, focus ring. Soft {colors.accent-soft}.
- **Link** ({colors.link}): inline text links only.

### Surface
- **Bg** ({colors.bg}) page; **Surface** ({colors.surface}) cards, sidebar, popup body; **Surface-2** ({colors.surface-2}) table header, hover rows, cipher blocks; **Surface-raised** ({colors.surface-raised}) modals, dropdowns, banners.
- **Border** ({colors.border}) dividers; **Border-strong** ({colors.border-strong}) input borders.

### Text
- {colors.text} primary · {colors.text-muted} secondary · {colors.text-subtle} captions, placeholders, timestamps.

### Semantic
- Success {colors.success}, Warning {colors.warning} (also "Locked" and "Tracking paused"), Danger {colors.danger} (destructive + errors), Info {colors.info}; each has a `-soft` background for alerts.

### Cookie categories
| Category | Text | Background |
|---|---|---|
| Essential | {colors.cat-essential-fg} | {colors.cat-essential-bg} |
| Functional | {colors.cat-functional-fg} | {colors.cat-functional-bg} |
| Analytics | {colors.cat-analytics-fg} | {colors.cat-analytics-bg} |
| Advertising | {colors.cat-advertising-fg} | {colors.cat-advertising-bg} |
| Unknown | {colors.cat-unknown-fg} | {colors.cat-unknown-bg} |
First-party uses the teal accent pair; third-party uses the advertising pair.

## Typography

### Font Family
- **Sans:** `ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, "Noto Sans", sans-serif` — no bundled web fonts (CSP + size).
- **Mono:** `ui-monospace, "SFMono-Regular", "JetBrains Mono", Menlo, Consolas, "Liberation Mono", monospace` — ciphertext, IVs, Recovery Key, generated passwords.

### Hierarchy
| Token | Size / line | Weight | Use |
|---|---|---|---|
| display | 30 / 36 | 700 | Welcome headline only |
| h1 | 24 / 32 | 650 | Page titles |
| h2 | 20 / 28 | 600 | Section + modal titles |
| h3 | 16 / 24 | 600 | Card titles, wordmark |
| body | 14 / 20 | 400 | Default |
| body-strong | 14 / 20 | 600 | Labels, emphasis |
| small | 13 / 18 | 400 | Helper text |
| caption | 12 / 16 | 500 | Badges, chips, timestamps |
| mono | 13 / 20 | 400 | Cipher blocks |
| mono-lg | 20 / 28 | 500, +0.04em | Recovery Key, generator preview |

### Principles
- Copy comes verbatim from `docs/02_AppFlow.md`; new copy is sentence case.
- Tables and counts use `tabular-nums`. Ciphertext wraps with `overflow-wrap: anywhere`.
- Popup sets `html { font-size: 87.5% }` so the same scale shrinks proportionally.

## Layout

### Spacing System
4 px base; only tokens 1–16 above (Tailwind default scale). No arbitrary values. Field gap 16 px, section gap 32 px, card padding 16 px (popup) / 24 px (dashboard).

### Grid & Container
- Popup: fixed 380 × 560; header 56, tabs 40, footer 40; body scrolls with 12 px padding.
- Dashboard: sidebar 240 px (collapses to 64 px icons below 900 px), top bar 64 px, content max 1040 px with 32 px padding.
- Auth screens: centered card max 440 px, padding 32 px.

### Whitespace Philosophy
Tool UI: dense enough to scan a cookie list or 200 passwords quickly (rows 44–52 px), but never cramped — one primary action per view, generous separation between groups.

## Elevation & Depth
- Borders do most of the separation; shadows are subtle.
- `shadow-sm` `0 1px 2px rgba(15,23,42,0.06)` (cards) · `shadow-md` `0 4px 12px rgba(15,23,42,0.08)` (dropdowns, toasts) · `shadow-lg` `0 12px 32px rgba(15,23,42,0.12)` (modals, save banner). Dark theme uses black at 0.4/0.5/0.6.
- Modal scrim `rgba(15,23,42,0.45)` light / `rgba(0,0,0,0.6)` dark.

## Shapes

### Border Radius Scale
{rounded.sm} 6 px inputs, buttons · {rounded.md} 10 px cards, dropdowns, banners · {rounded.lg} 14 px modals · {rounded.full} chips, badges, toggles, avatars.

### Icons
lucide-react only, 1.75 stroke: 16 px inline, 20 px in buttons/nav, 48 px in empty states. Site avatars are first-letter tiles (no favicon fetching — privacy).

## Components

### Buttons
Variants primary / secondary / ghost / danger / danger-ghost / accent; sizes 32 / 40 / 48 px. **Every state is required:** default, hover, active (`brightness(0.92)`), focus-visible (2 px teal ring, 2 px offset), disabled (50 % opacity, `aria-disabled`), **loading (spinner replaces label, width kept, `aria-busy`, clicks ignored)**.

### Inputs & Forms
40 px, {rounded.sm}, 1 px {colors.border-strong}. States: hover, focus (navy border + ring), error (danger border + message + `aria-invalid`), disabled, read-only. Password inputs have an Eye/EyeOff toggle with `aria-label`. 6-box code input; Recovery Key input auto-uppercases and inserts dashes.

### Cards & Containers
Popup cards on {colors.surface}; dashboard cards on {colors.surface-raised} with 1 px border. Interactive cards get hover {colors.surface-2} + focus ring.

### Badges & Chips
Category badges (caption, 20 px, pill). Party badges "1st party" / "3rd party". Flag chips (Secure, HttpOnly, SameSite, Partitioned) are outlined; SameSite=None without Secure uses warning tone. Vault chip: Signed out (unknown tones) / Locked (warning) / Unlocked (teal).

### Navigation
Sidebar items 40 px; active = {colors.primary-soft} bg + navy text; "Lock now" ghost button pinned to the bottom. Popup tabs are underline tabs (2 px navy underline).

### Feedback
Toasts (bottom-right dashboard, bottom-center popup, max 2, 4 s / 6 s errors), inline alerts (soft bg + icon), skeletons (surface-2, pulse), empty states (48 px icon, h3 title, one sentence, optional action).

### Security-specific
- **Cipher block:** label + mono text on {colors.surface-2}, max-height 120 px, copy button top-right.
- **Save banner (in page):** 360 px, top-right 16 px, shadow-lg, brand mark + title + website URL (caption, text-subtle) + username + masked password with a [Show]/[Hide] eye text button (24 px, same origin only) + [Save]/[Update] primary + [Not now] ghost. Shown only after the site confirmed the login / registration / password change succeeded.
- **Account chooser:** under the field, ≥ 260 px wide, 40 px rows, header "Fill with SecureVault"; active row = surface-2 + 1 px accent ring (D-21).
- **Fill chip:** 24 px pill inside the username/password field's right edge, accent-soft, "Fill with SecureVault" — autofill is user-initiated (D-20).
- **Locked hint:** 24 px pill inside the password field's right edge, warning-soft.
- **Autofill highlight:** 2 px teal outline for 2 s.

## Do's and Don'ts

### Do
- Use tokens via Tailwind theme classes (`bg-surface`, `text-muted`); never raw hex in components.
- Keep one primary action per view; destructive actions use danger variants and a confirm modal.
- Show explicit loading, empty, error and disabled states for every async view and button.
- Keep hit targets ≥ 24 × 24 px (WCAG 2.2 2.5.8); icon-only buttons need `aria-label`.
- Show focus with `:focus-visible` outlines; respect `prefers-reduced-motion`.
- Treat ciphertext displays as first-class content — aligned, wrapped, copyable.

### Don't
- Don't use gradients (especially purple-to-blue gradient text), glassmorphism, neon glows, or decorative blobs.
- Don't put emoji or emoji tiles in UI chrome; use lucide icons.
- Don't add hero sections, marketing copy, stock photos, or illustrations.
- Don't introduce new colors, radii, font sizes, or shadows outside this file.
- Don't use teal for large fills or backgrounds; it is a signal color.
- Don't disable zoom (`user-scalable=no`, `maximum-scale=1`).
- Don't show cookie values, real passwords by default, or anything fetched from third-party servers (favicons, fonts).

## Responsive Behavior

### Breakpoints
| Surface | Width | Behavior |
|---|---|---|
| Popup | 380 px fixed | single column, body scrolls |
| Dashboard | ≥ 1024 px | full sidebar |
| Dashboard | 900–1023 px | full sidebar, content padding 24 px |
| Dashboard | < 900 px | sidebar collapses to 64 px icon rail |
| In-page widgets | any page | px units only; banner max-width `calc(100vw - 32px)` |

### Touch Targets
Desktop-only product, but all targets ≥ 24 px and controls 32–48 px tall.

## Iteration Guide
1. Read this file and `docs/03_UI_Spec.md` §6 for the component's required states before editing.
2. Reference components by their `components:` token name.
3. Change tokens here **and** in `docs/03_UI_Spec.md` + `apps/extension/src/ui/theme/tokens.css` together.
4. Run `npx @google/design.md@0.4.0 lint DESIGN.md` after edits.
5. Verify rendered results in both themes (Playwright MCP screenshots) before marking a step done.

## Known Gaps
- Exact chart/data-viz styling is not specified (no charts in MVP besides the popup's category mini-bar).
- Content-script widgets follow only `prefers-color-scheme`, not the user's theme setting.
- Spacing keys are numeric strings to mirror Tailwind's scale.
