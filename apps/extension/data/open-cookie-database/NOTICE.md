# Open Cookie Database — attribution

SecureVault bundles data from the **Open Cookie Database** by Jaap Kwakman and contributors,
licensed under the Apache License 2.0 (see `LICENSE` in this folder).

- Source: https://github.com/jkwakman/Open-Cookie-Database
- Pinned commit: `7786335566460016f07a50705a92fc781c976f6f` (2026-11-06), file `open-cookie-database.csv`
- Rows: 2,288 (2,025 exact names, 263 wildcard prefixes)
- SHA-256 of the bundled CSV: `ed4836ea285719d77c7340582be68d355f7358edded50e6b96bb3139fc0eb8c0`
- Fetched from the pinned commit on 2026-11-30; not modified.

Changes made by SecureVault: none to the CSV. `scripts/build-cookie-db.ts` derives
`src/background/cookie-tracker/cookie-db.generated.json` from it (name → category, platform,
description; categories mapped as in TRD §11.4). Re-run only when the pinned commit changes.
