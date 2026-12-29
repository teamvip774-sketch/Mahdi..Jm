# Security Summary

This development-only audit, Phase 2 storage safety upgrade, and Final Reliability & Readiness pass covered **JAMAATNA SHOOT ROOM** on `ais-dev` only, leaving `ais-pre` untouched, preserving the Obsidian dark + Arabic RTL interface, and keeping `/data/store.json` and `/data/uploads/` untouched (SHA-256 verified identical before and after all tests; mutating checks ran strictly in isolated temporary `JAMAATNA_DATA_DIR` folders).

## Confirmed Findings & Improvements

1. **Dependency Vulnerability Patch (`package.json`, `bun.lock`):**
   - Overrode transitive `minimatch` from `10.2.6` to `^11.0.31` under `archiver@8.0.0 > readdir-glob@3.0.1`.
   - Re-ran `bun audit --prod`: **0 vulnerabilities found across 251 packages**.
   - Verified runtime compatibility of `archiver@8.0.0` + `minimatch@11.0.31` by exporting, previewing, canceling, and restoring a 12.60 MB+ ZIP archive end-to-end through the real UI and on a clean recovery instance.

2. **Hosting Storage Honesty & Off-Server Warning (`server.ts`, `src/sections/SettingsSection.tsx`, `BACKUP_GUIDE.md`):**
   - Hosting environment uses an **ephemeral `overlay` filesystem** with **no Persistent Volume or Persistent Disk attached**. No false claim of permanent storage was made, and no paid/external service was added.
   - Upgraded the Settings storage banner to a clear warning state (`AlertTriangle` + terracotta border) whenever `isEphemeralOverlay` is `true`, explicitly instructing the owner to download full ZIP backups off-server regularly.
   - Added concise Arabic documentation in `BACKUP_GUIDE.md` and an expandable inline **«دليل سريع للنسخ الاحتياطي والاستعادة»** inside Settings.

3. **Verified Server-Side Last Backup Export (`src/types.ts`, `server/store.ts`, `server/zipBackup.ts`, `server.ts`, `src/sections/SettingsSection.tsx`):**
   - Added `lastBackupExport` (`at`, `byId`, `byName`, `format`, `mediaCount`, `totalBytes`) exposed to **`owner` only** inside `buildWorkspaceSnapshot()` (editors/viewers receive `null`/omitted).
   - Recorded `lastBackupExport` (and emitted `workspace:changed`) **only** when `res.on('finish')` confirms `res.writableFinished === true`, preventing aborted downloads from counting as completed backups.
   - Displayed the verified timestamp (or empty-state warning before any export) in Settings with an explicit note that the app confirms server transmission only and cannot verify whether the file remains saved on the user's personal device.

4. **Streaming ZIP Backup Export & Safe Preview/Restore (`server/zipBackup.ts`):**
   - Owner-only streaming export (`manifest.json` with SHA-256 checksums, `data.json` without secrets, raw `media/` with `store: true`, no 10 MB/40 MB cap).
   - Owner-only preview/apply/cancel restore with Zip-Slip blocking, symlink rejection, SHA-256 & byte verification, magic-byte validation, default non-destructive `merge` mode, automatic `store.pre-restore.<timestamp>.json` safety snapshots (retaining latest 5), and staged-file cleanup on cancel or apply.

5. **Versioned Reorders, Persistent Rate Limiter & Earlier RBAC/Sync Hardening:**
   - All 4 reorder routes enforce `expectedVersion` (`400 MISSING_VERSION` / `409 VERSION_CONFLICT`) and log actor-attributed activity.
   - `server/rateLimit.ts` persists login throttling in `DATA_DIR/rate-limits.json` across server restarts.
   - Single-use invites, Owner/Editor/Viewer RBAC, live WebSocket sync, Origin validation, immediate WS termination on logout, image magic-byte validation, `413 LIMIT_FILE_SIZE` limits, nested folders/albums with cycle guard, and foreign-ID checks remain active.

## Remaining Limitations & Notes

- **No Persistent Disk in Current Hosting:** Container rebuilds or replacements can erase local `data/` until an external persistent database/object store is approved or the app is deployed with a mounted Persistent Volume configured via `JAMAATNA_DATA_DIR`.
- **Peer Version Note:** `readdir-glob@3.0.1` declares `minimatch ^10.2.2`, while the security override pins `minimatch@11.0.31`; runtime ZIP export, preview, cancel, and restore all succeeded cleanly, though major-version updates to `archiver`/`readdir-glob` should be watched when upgrading dependencies.
- **Real vs Simulated Container Rebuild:** Full container rebuilds cannot be triggered from inside the running container, so recovery was verified by booting a clean isolated server with an empty `data/` directory and restoring the UI-exported ZIP archive.

---

## PoC Verification

- **Dependency Audit:** `bun audit --prod` -> **`No vulnerabilities found (checked 251 packages)`**; `bun why minimatch` -> **`minimatch@11.0.31`**.
- **Typecheck & Production Build:** `tsc --noEmit` (`lint_applet`) and `vite build && esbuild server.ts` (`compile_applet`) both succeeded cleanly.
- **Full Multi-Context Browser UI Suite (Playwright headless Chromium, isolated `PORT=3097`, 37/37 PASS):**
  - Default Arabic RTL layout (`dir="rtl"`) and RTL↔LTR toggle working without errors.
  - Owner setup, ephemeral `overlay` warning banner, initial empty **«آخر تصدير مكتمل من الخادم»** + honest device disclaimer, and expandable inline quick guide referencing `BACKUP_GUIDE.md`.
  - Invite creation and separate browser contexts for **Editor** and **Viewer**: UI controls properly hidden/read-only; Editor API calls to `/api/backup/export-zip` and `/api/invites` returned **`403`** and `lastBackupExport` remained `null`; Viewer API calls to `/api/plans`, `/api/albums`, and `/api/backup/export-zip` returned **`403`**.
  - Live WebSocket sync verified in both directions (Editor→Owner and Owner→Editor).
  - Large valid PNG upload (**12.60 MB**, `2200×2200`), album creation, moving photo into album, full page reload, reopening album, and reopening lightbox (`naturalWidth === 2200`, `naturalHeight === 2200`).
  - Full ZIP download from UI (`jamaatna-backup-2026-12-29.zip`, ~13 MB) triggered live WebSocket update of **«آخر تصدير مكتمل من الخادم»** with format `ZIP`, media count, size, and owner name.
  - Edited shoot plan after export to create a real version conflict -> uploaded ZIP into **معاينة واستعادة ZIP** -> verified preview showed SHA-256 verified media, conflict count, and edited plan sample -> clicked **إلغاء** (verified `staging/` held only `pending-restores.json` = `{}`) -> re-uploaded ZIP -> confirmed default safe `merge` mode -> verified `store.pre-restore.*.json` created and **edited plan title was NOT overwritten**.
  - **Errors:** `0` console errors, `0` page errors, `0` WebSocket errors, `0` 5xx responses (ignoring expected negative RBAC `403` probes executed deliberately by the test).
- **Isolated Fresh Recovery Verification (`PORT=3098`, empty `JAMAATNA_DATA_DIR`):** Restored the UI-exported ZIP onto a fresh instance (`mediaVerified: 1`, `mediaCorrupted: 0`, `mediaMissingInZip: 0`, `mediaRestored: 1`, `safetySnapshotCreated: true`); downloaded `/api/media/:id` returned `200 image/png`, `13,213,828` bytes, **exact SHA-256 match** (`1ac562488a2af8ec0c3db1a66d32fc031f9d725f4a34b3cbc1f798e4dcfd15e5`), album relation preserved, and shoot plan restored.
- **Real Workspace Data Integrity (`ais-dev`):** `data/store.json` SHA-256 identical before and after all tests (`d79fd982bab1f699d740021694e99cf2243b34331551cec030b3483b552c44bd`). `http://localhost:3000/api/health` returned `200 {"ok":true}`, and unauthenticated `/api/storage/status` returned `401`.
- **Earlier Suites (Retained):** Phase 1 Audit (`15/15 PASS`) and Phase 2 Safety Suite (`9/9 PASS`, including 16 MB PNG + 30 MB PDF, versioned reorder `400`/`409`, Zip-Slip `400`, restart persistence, and persistent `429` rate limit).
