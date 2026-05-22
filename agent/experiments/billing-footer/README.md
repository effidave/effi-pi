# pi-billing-footer

A [pi](https://github.com/earendil-works/pi-coding-agent) extension that replaces the default footer with a three-zone status bar showing session tokens/cost, live GitHub Copilot billing data, and your model + git branch — plus any chips other extensions set via `ctx.ui.setStatus()`.

```
↑48.2k ↓12.1k $0.234   💳 May $176.96 · today 214 req · ↻ 0:23   role:legal │ claude-sonnet-4.6 (main)
└── session stats ─┘   └── billing zone ─────────────────────┘   └── extension chips + model + branch ─┘
```

The billing zone polls the GitHub Copilot premium-request billing API on a 1-minute cache and re-fetches automatically after each agent completion. A per-day JSON log is written to `~/.pi/agent/extensions/billing-footer/logs/`, rotated to the last 7 days.

---

## Install

The extension lives at `~/.pi/agent/extensions/billing-footer/`. Load it ad-hoc with:

```bash
pi --extension ~/.pi/agent/extensions/billing-footer/index.ts
```

Or register it permanently in `~/.pi/agent/settings.json`:

```json
{
  "extensions": ["~/.pi/agent/extensions/billing-footer/index.ts"]
}
```

---

## Configuration

Two environment variables:

| Variable | Required | Default | Purpose |
|---|---|---|---|
| `GITHUB_PLAN_TOKEN` | yes | — | Fine-grained personal access token with the **Plan** read permission. Without it the footer shows "no token set". See `~/.pi/agent/skills/copilot-billing/SKILL.md` for setup. |
| `GITHUB_USERNAME` | no | `effidave` | The GitHub username whose Copilot billing is queried. **Change this to your own username** (or hardcode in `index.ts`). |

Add to `~/.profile` / `~/.zprofile` and restart your shell.

---

## Commands

| Command | Effect |
|---|---|
| `/billing-footer` | Toggle the custom footer on/off. Choice is **sticky across sessions** — restored from session history on reload/restart. |
| `/billing-refresh` | Force an immediate re-fetch. Clears the "no token" guard so you can retry after fixing your env. |
| `/billing-logs` | Print the directory containing per-day billing log files. |

---

## Status chip rendering

The right zone of the footer renders all chips set via `ctx.ui.setStatus(key, text)` from any extension, before the model + branch. This means extensions like [role-switcher](../role-switcher/) remain visible even though we've replaced pi's built-in footer.

Lag: chips update via the 1-second ticker. Effectively instantaneous to the user.

---

## Coexistence

- **Other footer-replacing extensions** (e.g. `tomsej/pi-ext/custom-footer`): only one can be active. Whichever was loaded last wins. We don't currently detect or warn.
- **Status-setting extensions** (role-switcher, model-status, ssh, plan-mode, etc.): all rendered. No collision.

---

## Logs

Per-day JSON dumps at `~/.pi/agent/extensions/billing-footer/logs/YYYY-MM-DD.json`. 7-day rolling window — older files are deleted on each write. Each file contains the most recent successful fetch's full monthly + daily API responses.

---

## Architecture

- `index.ts` — extension entry, footer renderer, command handlers, lifecycle hooks.
- `billing.ts` — GitHub API client (native `fetch`, no deps). Typed error union.
- `logs.ts` — per-day log writer + rotation.
- `__tests__/billing-footer.test.ts` — pure-helper tests.

---

## Changelog

See [CHANGELOG.md](CHANGELOG.md).
