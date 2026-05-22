# Changelog

## 0.2.0 — 2026-05-18

Bug fixes + polish pass.

- **B1** Header docstring updated to "1-minute cache" (was "5-minute" — stale).
- **B2** `/billing-footer` toggle is now sticky across sessions via `pi.appendEntry("billing-footer-enabled", ...)` + session-start restore.
- **B3** Reload-state reset moved BEFORE `installFooter` so the freshly installed footer no longer renders leftover "fetching"/"no token" state.
- **B4** `doFetch` catch now type-guards the error shape; mismatched errors are tagged as generic `network` rather than corrupting `lastError`.
- **S4** Promise-based mutex (`inFlight`) replaces the `fetchState === "fetching"` check in `doFetch` — concurrent calls now de-duplicate cleanly.
- **Footer right zone** also renders chips set via `ctx.ui.setStatus()` from other extensions (e.g. role-switcher's `role:legal`). Previously these were captured by pi's FooterDataProvider but never displayed because our custom footer didn't read `getExtensionStatuses()`.
- Added `package.json`, `README.md`, `CHANGELOG.md`.
- Added `__tests__/billing-footer.test.ts` with pure-helper tests (fmtTokens, isBillingFetchError).

## 0.1.0 — 2026-04-??

Initial release.

- Three-zone footer: session tokens/cost (left) · billing zone (middle) · model + branch (right).
- GitHub Copilot premium-request billing API client (native `fetch`).
- 1-minute fetch cache with countdown display.
- Auto re-fetch on `agent_end` when stale.
- Per-day JSON logs with 7-day rolling rotation.
- Commands: `/billing-footer`, `/billing-refresh`, `/billing-logs`.
