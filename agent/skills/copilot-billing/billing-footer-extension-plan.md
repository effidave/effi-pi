# Plan: `billing-footer` pi Extension

> Fetches GitHub Copilot billing data after each agent completion and renders a live
> summary in the pi footer: current-month spend, today's request count, and a countdown
> to the next cache refresh.

---

## Footer Mockup

Full-width terminal (≈120 cols). The footer is a **single line**, always visible.

```
┌──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
│ ↑48.2k ↓12.1k $0.234   💳 May $176.96 billed · today 214 req · ↻ 4:23   claude-sonnet-4.6 (main)                   │
└──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
  └── session stats ────┘  └───────────────── billing zone ────────────────┘  └──── model · git branch ──────────────┘
```

### Zone breakdown

| Zone | Content | Source |
|---|---|---|
| Left | `↑48.2k ↓12.1k $0.234` | pi session (input tokens · output tokens · session cost) |
| Middle | `💳 May $176.96 billed · today 214 req · ↻ 4:23` | GitHub API (cached) |
| Right | `claude-sonnet-4.6 (main)` | `ctx.model.id` · `footerData.getGitBranch()` |

### Middle zone states

```
Normal:   💳 May $176.96 billed · today 214 req · ↻ 4:23
Loading:  💳 fetching…
No token: 💳 no token set
Error:    💳 API error · last: $176.96 · ↻ 4:23
Expired:  💳 May $176.96 billed · today 214 req · ↻ now
```

The `↻ 4:23` countdown ticks live every second via a `setInterval` inside the footer
factory — no user action required.

---

## Two API Calls Per Refresh

Each refresh cycle makes **two** calls using `GITHUB_PLAN_TOKEN` + `@octokit/core`.
Both use the same endpoint — the `day` parameter switches between monthly and daily scope.

### Monthly (no `day` param)
```
GET /users/{username}/settings/billing/premium_request/usage
    ?month=5&year=2026
```
Response shape (from live snapshots):
```json
{
  "timePeriod": { "year": 2026, "month": 5 },
  "user": "effidave",
  "usageItems": [
    {
      "model": "Claude Sonnet 4.6",
      "sku": "Copilot Premium Request",
      "grossQuantity": 269.0,
      "grossAmount": 10.76,
      "discountAmount": 0.28,
      "netAmount": 10.48
    }
    // … one row per model
  ]
}
```
→ **Monthly spend** = `sum(usageItems[*].netAmount)`

### Daily (today, with `day` param)
```
GET /users/{username}/settings/billing/premium_request/usage
    ?month=5&year=2026&day=13
```
Same structure, scoped to that calendar day.  
→ **Today's requests** = `sum(usageItems[*].grossQuantity)`

---

## Files

```
~/.pi/agent/extensions/billing-footer/
├── index.ts        ← extension wiring (events, footer, commands)
├── billing.ts      ← GitHub API fetch + data types
├── logs.ts         ← log file read/write/rotate logic
├── package.json    ← { "dependencies": { "@octokit/core": "^5.0.0" } }
└── logs/           ← per-day API snapshots (auto-created, max 7 files)
    ├── 2026-05-07.json
    ├── 2026-05-08.json
    └── … up to 2026-05-13.json
```

Run `npm install` once in the extension directory after creation.

---

## Per-Day Log Files

After every successful API fetch, both responses (monthly + daily) are written to a
single JSON file named `YYYY-MM-DD.json` for today's date. The logs directory is kept
to a **rolling window of 7 files** — anything older is deleted on each write.

### Log file format

```json
// logs/2026-05-13.json
{
  "date": "2026-05-13",
  "fetchedAt": "2026-05-13T16:45:22.000Z",
  "monthly": {
    "timePeriod": { "year": 2026, "month": 5 },
    "user": "effidave",
    "usageItems": [
      {
        "model": "Claude Opus 4.7",
        "sku": "Copilot Premium Request",
        "grossQuantity": 4290.0,
        "grossAmount": 171.60,
        "discountAmount": 59.71,
        "netAmount": 111.89
      }
      // … one row per model
    ]
  },
  "daily": {
    "timePeriod": { "year": 2026, "month": 5, "day": 13 },
    "user": "effidave",
    "usageItems": [
      {
        "model": "Claude Sonnet 4.6",
        "sku": "Copilot Premium Request",
        "grossQuantity": 36.0,
        "grossAmount": 1.44,
        "discountAmount": 0.0,
        "netAmount": 1.44
      }
      // … one row per model
    ]
  }
}
```

If a file already exists for today (e.g. a second fetch within the same day), it is
**overwritten** with the fresher data — only one file per calendar day is kept.

### Rotation

On every write, `logs.ts` reads the directory, sorts files by name (ISO dates sort
correctly lexicographically), and deletes any beyond the 7 most recent.

```
logs/
  2026-05-07.json  ← oldest kept
  2026-05-08.json
  2026-05-09.json
  2026-05-10.json
  2026-05-11.json
  2026-05-12.json
  2026-05-13.json  ← today (just written)
  — 2026-05-06.json deleted —
```

### Agent insight queries

Because the log files are plain JSON in a stable path, the agent can read them with the
`read` tool and answer questions such as:

| User asks | Agent approach |
|---|---|
| "How much did I spend yesterday?" | Read `2026-05-12.json` → `sum(monthly.usageItems[*].netAmount)` |
| "Which model used the most requests today?" | Read today's log → sort `daily.usageItems` by `grossQuantity` |
| "Show me my spend trend this week" | Read all 7 log files, extract daily `netAmount` totals, present as table |
| "Am I spending more than last week?" | Compare oldest vs newest monthly totals across stored files |
| "What was my biggest discount day?" | Read all logs, sum `discountAmount` per day, find max |

The `/billing-logs` command (see Commands below) prints the logs directory path so the
agent always knows where to look.

---

## Data Flow

```
session_start
    │
    ├─ install setFooter() with 1-second setInterval for countdown ticks
    └─ kick off initial fetch (both monthly + daily)

agent_end fires (after every completion)
    │
    ├─ cache age < TTL (5 min)? ──── yes ──► skip, footer already current
    │
    └─ no: fetch monthly + daily in parallel
           │
           ├─ update module-level cache { monthly, daily, fetchedAt }
           ├─ write logs/YYYY-MM-DD.json  (overwrite if same day)
           ├─ rotate: delete files beyond 7 most recent
           └─ tui.requestRender()  ← footer re-renders with new numbers

setInterval (1 second, inside footer factory)
    └─ tui.requestRender()  ← countdown digit ticks down live
```

---

## State shape (module-level)

```typescript
interface BillingCache {
  monthlyBilled: number;       // sum netAmount across all models for the month
  todayRequests: number;       // sum grossQuantity across all models for today
  month: number;               // 1-12
  year: number;
  fetchedAt: number;           // Date.now() at time of fetch
}

let cache: BillingCache | null = null;
let fetchState: "idle" | "fetching" | "error" = "idle";
let lastError: string | null = null;
const CACHE_TTL_MS = 5 * 60 * 1000;   // 5 minutes
```

---

## Countdown timer mechanics

The countdown is computed **purely at render time** — no extra state needed:

```typescript
render(width: number): string[] {
  const remainingMs = cache
    ? Math.max(0, CACHE_TTL_MS - (Date.now() - cache.fetchedAt))
    : 0;

  const mins = Math.floor(remainingMs / 60_000);
  const secs = Math.floor((remainingMs % 60_000) / 1000);
  const countdown = remainingMs === 0
    ? "now"
    : `${mins}:${String(secs).padStart(2, "0")}`;

  // … build footer string using countdown
}
```

The `setInterval` (1 000 ms) fires `tui.requestRender()` so the digit updates every second.
It is created inside the `setFooter()` factory and torn down in `dispose()`.

```typescript
ctx.ui.setFooter((tui, theme, footerData) => {
  const ticker = setInterval(() => tui.requestRender(), 1_000);
  const unsub  = footerData.onBranchChange(() => tui.requestRender());

  return {
    dispose() {
      clearInterval(ticker);
      unsub();
    },
    invalidate() {},
    render(width) { /* … */ },
  };
});
```

---

## Events & commands

### Events

| Event | Action |
|---|---|
| `session_start` | Install footer; trigger initial fetch |
| `agent_end` | Trigger fetch if cache is stale |
| `session_shutdown` | Clear footer interval (handled by `dispose()`) |

### Commands

| Command | Effect |
|---|---|
| `/billing-footer` | Toggle the custom footer on/off (restores pi default when off) |
| `/billing-refresh` | Force immediate re-fetch regardless of cache age |
| `/billing-logs` | Print the logs directory path (so the agent knows where to find the JSON files) |

---

## Error handling

| Condition | Behaviour |
|---|---|
| `GITHUB_PLAN_TOKEN` not set | Middle zone shows `💳 no token set`; no API calls attempted |
| HTTP 403 | `fetchState = "error"`; shows `💳 API error`; retains last cache if present |
| HTTP 404 | Same as 403 |
| Network timeout | Same as 403; fetch aborted after 10 s |
| API returns empty `usageItems` | Shows `💳 May $0.00 · today 0 req` (valid zero-usage state) |

---

## Theme colours

| Element | `theme.fg()` colour |
|---|---|
| Session stats (left) | `"dim"` |
| 💳 icon + amounts | `"accent"` |
| Separators `·` | `"muted"` |
| Countdown `↻ 4:23` | `"dim"` (turns `"warning"` when < 30 s) |
| Error text | `"error"` |
| Model + branch (right) | `"dim"` |

---

## What to build next

Say **"build it"** to implement all three files (`index.ts`, `billing.ts`, `package.json`)
and get the one-time `npm install` command.
