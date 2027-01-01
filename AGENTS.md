# SmartTheater — Workspace Guidelines

## Git Workflow (Mandatory)
- Always stage, commit, and push verified source changes to `origin/main` with a concise conventional commit message (e.g., `fix: ...`, `feat: ...`).
- Never stage `.pyc` / `__pycache__` files, `.env`, secrets, `node_modules/`, `.venv/`, or `dist/`.

## Environment & CLI (Windows / PowerShell 5.1)
- Use `;` (and check `$LASTEXITCODE`) instead of `&&` or `||` when chaining commands in PowerShell 5.1.
- Prefix database CLI commands (`alembic`, `python -m app.db.seed`) with `$env:DEBUG = "false"` so `echo=settings.DEBUG` does not flood the terminal with SQL logs.
- Use `SmartTheater\backend\.venv\Scripts\python.exe -m pip ...` instead of `pip.exe` directly.
- Alembic revision IDs in `alembic/versions/` must be **≤ 32 characters** (`alembic_version.version_num` is `VARCHAR(32)`).
- FastAPI `0.165` hides route paths behind `_IncludedRouter`; inspect routes via `app.openapi()["paths"]`.

## Architecture & Multi-Tenant Security
- Preserve the existing Super Admin implementation (`AdminLoginPage.jsx`, `DashboardAnalyticsPage.jsx`, `PlatformGovernancePage.jsx`) — extend rather than recreate or remove working modules.
- Keep the three authentication portals strictly separated:
  - Customer: `POST /api/auth/customer/login` (`http://localhost:5173/login`)
  - Theater Owner/Staff: `POST /api/auth/theater/login` (`http://localhost:5174/theater-login`)
  - Super Admin: `POST /api/auth/super-admin/login` (`http://localhost:5174/super-admin-login`)
- Never trust client-supplied `theater_id` for theater-scoped roles (`Theater Admin`, `Theater Manager`, `Booking Staff`, `Ticket Validator`); always enforce via `get_scoped_theater_id()` / `assert_theater_access()`.
- Keep existing `SeatType` DB enum values (`standard`, `premium`, `recliner`); display as **Silver / Gold / Platinum** in UI.
- Preserve approved Customer Portal UI decisions: Nashik default city, Maharashtrian demo names, original TMDB posters, minimal top Navbar (`Logo → Movie Search Bar` on left, `City → Profile Dropdown` on right), single **Settings** link to `/profile` (default theme `system`).

## Verification Before Committing
- Whenever an `edit_file` reports more replacements than expected, immediately inspect the affected functions before moving on.
- Before committing code changes: run `py_compile` on modified backend files, rebuild affected frontends (`npm run build`), and test critical end-to-end paths (including `cancel_booking`, cross-tenant `403`, and cleanup of any temporary test rows).
