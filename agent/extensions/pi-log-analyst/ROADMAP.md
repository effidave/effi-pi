# pi-log-analyst — ROADMAP

> Maintainer-facing forward plan. The current shipped surface is a Phase 1 MVP: three deterministic tools (`analyse_session_log`, `list_sessions`, `extract_reasoning_traces`) and two slash commands (`/log-analyse`, `/log-traces`), with no LLM calls and no event subscriptions. This document plans the path from MVP to a release-quality, broadly-useful pi extension.
>
> Two compliance audits already exist (med + hi tier, see `C:\Users\DavidSant\watchers\_data\ext-check-hi.md.logs\2026\05\2026-05-15.md` and `ext-check-med.md`). This roadmap is the action plan derived from them, not a re-statement.

---

## TL;DR — Phase order at a glance

| Phase | Goal | Blocking? |
|---|---|---|
| **1.5 — Immediate actions** | Fix every `❌ Violation` from the audits. Gates 1–4 of the production checklist. | ✅ Block external release |
| **2 — Discoverability + UX** | LLM actually reaches for the tools; analyses surface in the conversation, not a toast. Gates 5–6. | ✅ Block "useful out of the box" claim |
| **2.5 — Polish** | TUI rendering, session-state restoration, bookmarks. Gate 7. | ⚠️ Quality gate |
| **3 — Forward compatibility** | Schema stability, async factory, namespacing. Gate 8. | ⚠️ Required before public listing |
| **4+ — Research / moonshots** | Live provider hooks, cross-session telemetry, CI integration. | ❌ Optional |

---

## Phase 1.5 — Immediate Actions (pre-release blockers)

These map 1:1 to the audits. They are not "future work" — they are the conditions for the extension being correct under its current stated scope.

| # | Fix | Source |
|---|---|---|
| 1 | Replace local `ExtensionAPI` stub with real `import type` from `@earendil-works/pi-coding-agent` (pulls in `ExtensionContext`, `ExtensionCommandContext`) | med Violation 4, hi §1 |
| 2 | `severityThreshold`: `Type.Union(Literal)` → `StringEnum([...] as const)` from `@earendil-works/pi-ai` | med Violation 1, hi §4 |
| 3 | Replace `return { content: [{ text: "Error: …" }] }` with `throw new Error(...)` (all three tools) | med Violation 2, hi §5 |
| 4 | Remove `ctx.settings` (phantom). Pick a real config channel (see §5 below) | med Violation 3, hi §8 |
| 5 | Add `label`, `promptSnippet`, `promptGuidelines` to all three tools | med Gap 1–2, hi §2–3 |
| 6 | Truncate output + cap `details` collections in **all three** tools (use SDK exports) | hi §6, supp A2 |
| 7 | Honour `ctx.signal` end-to-end | hi §7, supp A3 |
| 8 | Path normalisation (`@` strip, `resolve(ctx.cwd, ...)`) | supp B2 |
| 9 | `/log-analyse` should `pi.sendMessage` the summary (so the LLM can act on it) | supp B4 |
| 10 | `/log-traces` should switch from `ctx.ui.notify` to `ctx.ui.editor` or a custom message renderer | med Gap 3, hi §9 |

The remainder of this document covers the **structural** changes that follow.

---

## 1 · Phase 1 MVP → Phase 2 Migration Paths

### 1.1 `prepareArguments` schema versioning

Once the extension is published, **stored tool calls in old session files become a public contract**. Pi resumes sessions and replays argument shapes through the current schema. The supported migration hook is `prepareArguments(args)` (runs **before** schema validation).

Pattern:

```ts
parameters: Type.Object({
  sessionPath: Type.String(),
  edits: Type.Array(Type.Object({ pattern: Type.String() })),
}),

prepareArguments(args) {
  if (!args || typeof args !== "object") return args;
  const a = args as { sessionPath?: string; pattern?: string; patterns?: string[]; edits?: any[] };

  // v1 → v2: top-level `pattern` was promoted into `edits[]`
  if (typeof a.pattern === "string" && a.edits === undefined) {
    return { ...a, edits: [{ pattern: a.pattern }] };
  }
  // v2 → v3: `patterns: string[]` was normalised to `edits: { pattern }[]`
  if (Array.isArray(a.patterns) && a.edits === undefined) {
    return { ...a, edits: a.patterns.map((pattern) => ({ pattern })) };
  }
  return a;
}
```

**Rule:** keep the public `parameters` schema strict and modern. Don't add `Type.Optional(Type.String())` deprecated fallbacks just to silence resumption errors — that's what `prepareArguments` is for. See [extensions.md "Argument preparation"].

### 1.2 Async factory refactor

Today the factory is synchronous and reads `signal-concerns.json` / `context-windows.json` lazily inside helpers. Promote to async to:

- Pre-load both JSON files once (faster first analysis, single source of truth)
- Read user config (Phase 1.5 fix #4) without paying per-tool-call IO
- Emit a clean startup error if config is malformed (vs surfacing it deep inside an `execute`)

```ts
import { readFile } from "node:fs/promises";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

export default async function (pi: ExtensionAPI) {
  const here = dirname(fileURLToPath(import.meta.url));
  const [signalConcerns, contextWindows, userCfg] = await Promise.all([
    readFile(join(here, "signal-concerns.json"), "utf8").then(JSON.parse),
    readFile(join(here, "context-windows.json"), "utf8").then(JSON.parse),
    loadUserConfig(),
  ]);

  const config = mergeConfig(defaultConfig(), userCfg);
  // …pass `config`, `signalConcerns`, `contextWindows` into closures captured by tools/commands…
}
```

Per docs: pi awaits async factories before `session_start`, before `resources_discover`, and before queued `pi.registerProvider` calls flush. So model lists, skills, and prompts are guaranteed to see the loaded config.

### 1.3 `details` shape contract stabilisation

`extract_reasoning_traces` currently returns `details: out` — the helper's full output. That makes the helper's internal shape part of the on-disk session contract by accident. Fix:

```ts
export type ExtractTracesDetails = {
  traces: Array<{
    turnIndex: number;
    model: string;
    thinkingLevel: string;
    text: string;       // already maxTraceLength-bounded
    truncated: boolean;
    bytes: number;
  }>;
  totalTraces: number;   // before any cap
  truncated: boolean;    // any trace truncated, or list capped
};

async execute(...) {
  const out = await extractReasoningTraces(...);
  const details: ExtractTracesDetails = projectExtract(out, { maxTraces: 50 });
  return { content: [...], details };
}
```

Apply the same projection pattern to `analyse_session_log` (`AnalyseDetails`) and `list_sessions` (`ListSessionsDetails`). Export the types from `index.ts` so downstream `tool_result` middleware (and your own `renderResult`) can bind against them.

### 1.4 Future-proofing against schema evolution

| Change type | Strategy |
|---|---|
| Field renamed | `prepareArguments` rewrite (1.1) |
| Field removed | `prepareArguments` strips it; bump a `schemaVersion` field in `details` for telemetry |
| Field added | Always `Type.Optional(...)` first; promote to required only after one full release cycle |
| Tool removed | Keep registration as a thin shim that throws "deprecated, use X" — don't break old sessions silently |
| Tool renamed | Register both names for one release; old one's `execute` delegates and adds a deprecation `content` line |

---

## 2 · Cancellation & Performance — Phase 1.5 quick wins

### 2.1 Honour `ctx.signal` for large file streaming

The current implementation almost certainly does `await readFile(path, "utf8")` then `JSON.parse(line)` per line. For multi-MB session logs this:
- ignores `signal.aborted`
- holds the whole file in memory
- can OOM on a 100 MB session

Switch to a streamed reader with abort:

```ts
import { createReadStream } from "node:fs";
import { createInterface } from "node:readline";

async function* iterateJsonl(path: string, signal?: AbortSignal) {
  const stream = createReadStream(path, { encoding: "utf8" });
  signal?.addEventListener("abort", () => stream.destroy(new Error("aborted")));
  const rl = createInterface({ input: stream, crlfDelay: Infinity });
  for await (const line of rl) {
    if (signal?.aborted) throw new Error("aborted");
    if (!line.trim()) continue;
    yield JSON.parse(line);
  }
}
```

Then thread the signal through every helper:

```ts
async execute(_id, params, signal, _onUpdate, ctx) {
  if (signal?.aborted) return { content: [{ type: "text", text: "Cancelled" }] };
  const out = await analyseSessionLog(sessionPath, { config, signal });
  ...
}
```

### 2.2 Path normalisation

```ts
import { resolve, isAbsolute } from "node:path";

function normalisePath(raw: string, cwd: string): string {
  let p = raw.replace(/^@/, "");           // sloppy LLMs add @
  p = p.trim();
  if (!isAbsolute(p)) p = resolve(cwd, p); // relative → absolute
  return p;
}
```

Apply in `analyse_session_log` and `extract_reasoning_traces` (the two tools that take a path). `list_sessions` is unaffected.

### 2.3 Chunked reading + cancellation checkpoints

Even with a stream, parsing/scoring per line shouldn't starve the event loop. Yield every N lines:

```ts
let lineCount = 0;
for await (const entry of iterateJsonl(path, signal)) {
  scoreEntry(entry);
  if (++lineCount % 1000 === 0) {
    if (signal?.aborted) throw new Error("aborted");
    await new Promise(setImmediate);  // yield to event loop, allow Esc
  }
}
```

### 2.4 Signal propagation contract

Every helper that awaits IO accepts `signal?: AbortSignal` as a named option, never as a positional. That keeps call sites self-documenting and lets the test suite assert on it:

```ts
export async function analyseSessionLog(
  path: string,
  opts: { config: AnalystConfig; signal?: AbortSignal }
): Promise<AnalyseResult> { ... }
```

---

## 3 · LLM Integration & User Experience

### 3.1 `pi.sendMessage` to inject findings into the conversation

`/log-analyse` currently fires a 4-line toast and ends. The LLM never sees it. Fix:

```ts
pi.registerCommand("log-analyse", {
  handler: async (_args, ctx) => {
    await ctx.waitForIdle();             // safe to mutate session
    const out = await analyseSessionLog(...);

    pi.sendMessage({
      customType: "log-analyst:summary",
      content: renderSummaryForLLM(out), // markdown the model can read
      display: true,
      details: { schemaVersion: 1, summary: project(out, { maxSignals: 20 }) },
    }, { deliverAs: "nextTurn" });        // appears the next time the user prompts

    ctx.ui.notify("Analysis attached to next turn.", "info");
  },
});
```

`deliverAs: "nextTurn"` is the right mode — we're attaching context for the *user's next ask*, not steering an in-flight turn.

### 3.2 `terminate: true` on terminal tool calls

If a tool's purpose is to produce a final structured report (e.g. a future `audit_and_emit` tool that writes to disk and is meant to be the agent's last action), return `terminate: true`. Per docs, when **every** finalised tool result in a batch is terminating, the agent skips the follow-up LLM call:

```ts
return { content: [...], details: {...}, terminate: true };
```

Don't apply this to the existing tools — they're informational, the LLM should react to them. Reserve for explicit "emit and stop" flows. See `examples/extensions/structured-output.ts`.

### 3.3 Custom message renderer for analysis summaries

```ts
import { Text } from "@earendil-works/pi-tui";
import { keyHint } from "@earendil-works/pi-coding-agent";

pi.registerMessageRenderer("log-analyst:summary", (message, options, theme) => {
  const d = message.details as AnalystSummaryDetails | undefined;
  if (!d) return new Text(message.content, 0, 0);

  let text = theme.fg("toolTitle", theme.bold("Log analyst summary\n"));
  text += theme.fg("muted", `${d.signals.length} signals · ${d.recommendations.length} recommendations\n`);
  if (options.expanded) {
    for (const s of d.signals.slice(0, 10)) {
      const sevColor = s.severity === "high" ? "error" : s.severity === "medium" ? "warning" : "muted";
      text += `\n${theme.fg(sevColor, `[${s.severity}]`)} ${s.title}`;
    }
  } else {
    text += theme.fg("dim", `(${keyHint("app.tools.expand", "to expand")})`);
  }
  return new Text(text, 0, 0);
});
```

### 3.4 `pi.setLabel` for anti-pattern bookmarks

When the analyst detects a notable harness anti-pattern in a session entry (e.g., a tool-error retry loop), label that entry so it surfaces in `/tree`:

```ts
for (const finding of out.result.signals) {
  if (finding.severity === "high" && finding.entryId) {
    pi.setLabel(finding.entryId, `⚠ ${finding.code}`);
  }
}
```

Labels persist in the session and survive restarts. Combined with `/tree` navigation this turns the analyst into a navigable index of harness incidents.

---

## 4 · Output Discipline & Memory Management

### 4.1 Proper `truncateHead` / `truncateTail` usage

Use **head** for content where the start matters (signals are usually ranked by severity; first N is what counts). Use **tail** for logs/output where the end is the latest state.

```ts
import {
  truncateHead, truncateTail, formatSize,
  DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES,
} from "@earendil-works/pi-coding-agent";

const text = renderSignalsAsText(out.result.signals);
const t = truncateHead(text, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
let body = t.content;
if (t.truncated) {
  body += `\n\n[Truncated: ${t.outputLines}/${t.totalLines} lines, ${formatSize(t.outputBytes)}/${formatSize(t.totalBytes)}. Full report: ${out.mdPath}]`;
}
```

### 4.2 Stream large reports to temp files

For `analyse_session_log` results that exceed the truncation budget, write the full markdown to a temp file (or to `out.mdPath`, which already exists in the helper's contract) and only embed the path + summary in `details`:

```ts
return {
  content: [{ type: "text", text: body }],
  details: {
    schemaVersion: 1,
    counts: { signals: out.result.signals.length, recommendations: out.result.recommendations.length },
    paths: { json: out.jsonPath, md: out.mdPath },
    topSignals: out.result.signals.slice(0, 20),  // bounded preview
  } satisfies AnalyseDetails,
};
```

### 4.3 Lazy evaluation of recommendations

If recommendations are expensive to render (e.g., they include code snippets), only generate the top-N for the `details` payload; defer the rest to the on-disk `mdPath`:

```ts
const topRecs = recs.slice(0, 10).map(renderFull);
const restCount = recs.length - topRecs.length;
const details: AnalyseDetails = { recommendations: { top: topRecs, omitted: restCount, fullPath: mdPath } };
```

### 4.4 Cardinality limits

| Field | Cap | Rationale |
|---|---|---|
| `details.signals` (any tool) | 200 | More than this is noise; sort & truncate |
| `details.recommendations` | 100 | ditto |
| `details.items` (`list_sessions`) | `params.limit ?? 50` | Already implied by `limit` arg |
| `details.traces` (`extract_reasoning_traces`) | 50 | Per-trace `text` capped by `maxTraceLength` |
| Any `text` body | `DEFAULT_MAX_BYTES` (50 KB) | Hard SDK contract |

---

## 5 · Config Loading & Extensibility

### 5.1 Async factory pre-loads `signal-concerns.json`

Covered in §1.2. Reads happen once; helpers consume the in-memory copy.

### 5.2 `pi.registerFlag` for severity threshold and output format

```ts
pi.registerFlag("log-analyst-severity", {
  description: "Minimum signal severity to report",
  type: "string",
  default: "low",
});
pi.registerFlag("log-analyst-format", {
  description: "Output format: md | json | both",
  type: "string",
  default: "both",
});

// Read at execute time:
const severity = (pi.getFlag("log-analyst-severity") as string) ?? "low";
```

Flags are surfaced in `pi --help`, persist across sessions, and integrate with the existing CLI without inventing a settings channel.

### 5.3 Settings file (when `ctx.settings` or equivalent lands)

If a `ctx.settings` API is added upstream, gate adoption behind a runtime check:

```ts
const overrides =
  (ctx as any).settings?.["pi-log-analyst"] ??
  (await loadFromHomedirJson()) ??
  {};
```

Until then, the `pi.registerFlag` + JSON-file fallback is the supported channel.

### 5.4 Per-session config override via custom messages

For one-off overrides ("be strict for the next analysis only"), let users send a steering message:

```ts
pi.on("message_end", (event) => {
  if (event.message.role !== "user") return;
  const m = /\/log-analyst-config\s+(\{.*\})/s.exec(textOf(event.message));
  if (!m) return;
  sessionConfigOverrides = JSON.parse(m[1]);
});
```

Cheap, opt-in, doesn't pollute the slash command space.

---

## 6 · File Mutation Safety & Conflict Resolution

### 6.1 `withFileMutationQueue` for audit output paths

If `analyseSessionLog` writes `out.jsonPath` and `out.mdPath`, and those paths could ever overlap with a path the LLM is also editing in the same turn (parallel tool execution), wrap the writes:

```ts
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
import { resolve } from "node:path";

const absJson = resolve(ctx.cwd, out.jsonPath);
const absMd  = resolve(ctx.cwd, out.mdPath);

await withFileMutationQueue(absJson, () => writeFile(absJson, json, "utf8"));
await withFileMutationQueue(absMd,  () => writeFile(absMd,  md,   "utf8"));
```

Pass the **resolved absolute path**, not the raw arg. The helper canonicalises symlinks for existing files; for new files it falls back to the absolute path.

### 6.2 Temp file strategy

For very large reports, write to `os.tmpdir()` first, then atomic rename into place. Avoids partial-file readers seeing a half-written report:

```ts
import { tmpdir } from "node:os";
import { rename } from "node:fs/promises";
const tmp = join(tmpdir(), `pi-log-analyst-${Date.now()}.md`);
await writeFile(tmp, body, "utf8");
await rename(tmp, finalPath);
```

### 6.3 Collision detection

If `out.mdPath` already exists from a prior run, default to suffixing (`...-2.md`), but expose `--overwrite` via a flag for CI use:

```ts
const overwrite = pi.getFlag("log-analyst-overwrite") === true;
const targetPath = overwrite ? mdPath : await uniqueSuffixed(mdPath);
```

---

## 7 · Session Management & State Persistence

### 7.1 State restoration on session reload

Per docs, "Extensions with state should store it in tool result `details` for proper branching support". Combine with `pi.appendEntry` for non-tool state:

```ts
pi.appendEntry("log-analyst:run", {
  schemaVersion: 1,
  sessionPath, mdPath, jsonPath,
  ranAt: Date.now(),
  signalCount: out.result.signals.length,
});

pi.on("session_start", (_event, ctx) => {
  const runs: AnalystRun[] = [];
  for (const entry of ctx.sessionManager.getEntries()) {
    if (entry.type === "custom" && entry.customType === "log-analyst:run") {
      runs.push(entry.data as AnalystRun);
    }
  }
  // Use `runs` to restore the breadcrumb trail (§7.3).
});
```

### 7.2 `pi.setLabel` bookmarking

Covered in §3.4. Anti-pattern entries become navigable in `/tree`.

### 7.3 Breadcrumb trail of analyses within a session

Expose the restored `runs` via a slash command (`/log-analyst-history`) and a widget:

```ts
ctx.ui.setWidget("log-analyst-runs", runs.map(r =>
  `${new Date(r.ranAt).toISOString()} · ${r.signalCount} signals · ${r.mdPath}`
));
```

This gives users a persistent in-TUI record of every audit run in the current session.

---

## 8 · Phase 2+ Research & Moonshots

### 8.1 `after_provider_response` for live cost/token metrics

Subscribe and capture per-turn HTTP status, headers (`retry-after`, `x-ratelimit-*`), and timings:

```ts
pi.on("after_provider_response", (event) => {
  liveMetrics.push({
    ts: Date.now(),
    status: event.status,
    rateLimitRemaining: Number(event.headers["x-ratelimit-remaining"] ?? NaN),
    retryAfter: event.headers["retry-after"],
  });
});
```

Header availability depends on provider/transport, so design analyses to degrade gracefully when a metric is missing.

### 8.2 Time-series analysis across sessions

Today `list_sessions` enumerates files; combine with batch `analyseSessionLog` runs to surface trends:

- "Tool error rate climbed 3× this week"
- "Average reasoning length per turn doubled in claude-opus-4.7 sessions"
- "Compaction frequency anomalies clustered around `/fork` events"

Output as a separate `analyse_session_trends` tool with date-range params.

### 8.3 Real-time quality monitoring

Combine `tool_result`, `tool_execution_end`, and `message_end` subscriptions with a sliding-window scorer; raise `ctx.ui.setStatus("log-analyst", "⚠ retry-loop detected")` when a known anti-pattern fires *during* the session, not post-hoc.

Caveats:
- Don't `block: true` from `tool_call` based on heuristics — too noisy
- Use `setStatus` / `setWidget`, never `notify` (would spam)
- Make the watcher togglable via flag; off by default

### 8.4 CI integration

Expose `analyse_session_log` as a standalone Node CLI (re-export the helper) so CI can run:

```bash
npx pi-log-analyst-ci --session ./session.jsonl --threshold high --fail-on-violation
```

Exit non-zero on violations. Output JUnit XML for test reporters.

### 8.5 Tool name collision warning strategy

Today `list_sessions` is dangerously generic. Two-step plan:

1. **Phase 2 release:** add namespaced aliases (`log_analyst_list_sessions`, etc.). Keep old names as aliases that emit a deprecation `content` line.
2. **Phase 3 release:** make the namespaced names canonical; remove the bare names in a follow-up minor.

Coordinate with pi maintainers — propose a "third-party tool prefix" convention upstream so future built-ins don't clobber community extensions.

---

## 9 · Design Decisions & Technical Debt Notes

### 9.1 Why Phase 1 MVP chose a sync factory

Trade-off captured for posterity:

> Phase 1 deliberately deferred async factory to keep the loader one-pass and test-runnable without a pi runtime. The cost is per-invocation IO inside helpers and no place to surface config-load errors at startup. This is acceptable for an internal MVP; **Phase 2 must promote the factory to async** to support config pre-loading (§1.2) and graceful startup errors.

### 9.2 Schema stability gates before external release

Before publishing the extension to the npm/git pi package registry:

1. All three `parameters` schemas are frozen (no rename without `prepareArguments`)
2. All three `*Details` types are exported and versioned (`schemaVersion` field)
3. `prepareArguments` shims exist for every documented historical shape
4. `CHANGELOG.md` documents every schema change with the migration shim that handles it

### 9.3 Type narrowing strategy for `toolResult.details`

Choose one and stick with it:

- **Strict:** `details: AnalyseDetails` everywhere. Helpers build the typed shape directly.
- **Project-on-emit (recommended):** helpers return loose internal shapes; `index.ts` projects them to the typed `*Details` at the tool boundary. Keeps helpers refactor-friendly while making the on-disk contract explicit.

### 9.4 Testing strategy for schema migrations

Snapshot test directory `__tests__/fixtures/v1/`, `v2/`, `v3/` containing one `.jsonl` session per schema version. For each, the test:
1. Replays `prepareArguments` against the stored args
2. Validates the result against the current schema
3. Runs `execute()` against a synthetic ctx and asserts the `details` shape matches the latest `*Details` type

Run on every PR. Any new schema version without a fixture-and-test pair fails CI.

---

## 10 · Implementation Priority Matrix

### 10.1 High-impact, low-effort wins (do first)

| Action | Impact | Effort | Phase |
|---|---|---|---|
| Real `import type ExtensionAPI` | Surfaces 4+ other findings as compile errors | 5 min | 1.5 |
| `StringEnum` for `severityThreshold` | Unblocks Google models | 5 min | 1.5 |
| `throw` on errors | Restores `isError` propagation everywhere | 15 min | 1.5 |
| Add `label` / `promptSnippet` / `promptGuidelines` | LLM finally invokes the tools | 30 min | 1.5 |
| Path normalisation (`@`, relative) | Eliminates a class of silent failures | 30 min | 1.5 |
| `pi.sendMessage` from `/log-analyse` | Closes the LLM-can-act loop | 1 h | 2 |

### 10.2 Blocking-dependency chains

```
Async factory (§1.2)
  ├── Config pre-load (§5.1)
  ├── signal-concerns.json pre-load (§1.2)
  └── Startup error surfacing (§9.1)

Real ExtensionAPI typing (1.5 #1)
  ├── Catches StringEnum mistake (1.5 #2)
  ├── Catches ctx.settings phantom (1.5 #4)
  ├── Catches missing label (1.5 #5)
  └── Enables ExtensionCommandContext use (§3.1 ctx.waitForIdle)

*Details type exports (§1.3)
  ├── Enables custom renderResult (§3.3)
  ├── Enables external tool_result middleware
  └── Required for schema-migration tests (§9.4)

pi.sendMessage from /log-analyse (§3.1)
  └── pi.registerMessageRenderer needed (§3.3) — without it, summary is plain text
```

Plan the sequence: typing → throw + StringEnum → label/snippet/guidelines → async factory → details types → sendMessage + renderer → bookmarks.

### 10.3 Risk / reward

| Item | Reward | Risk if skipped | Risk if rushed |
|---|---|---|---|
| 1.5 fixes (Gates 1–4) | Correct behaviour on all providers | Silent breakage on Google; dormant tools; no error signalling | Low — they're well-documented contracts |
| Async factory + config | Faster tools, real user config | Per-call IO penalty; user config quietly ignored | Medium — startup errors could break existing sessions if the factory throws |
| `pi.sendMessage` integration | Tool actually closes the loop with the LLM | `/log-analyse` remains a useless toast | Low |
| `setLabel` bookmarks | Sessions become navigable indices | Findings vanish into a JSON file | Low |
| Live monitoring (§8.3) | Real-time anti-pattern detection | None — bonus feature | High — easy to spam UI; gate behind a flag, off by default |
| CI mode (§8.4) | Extension becomes part of the harness CI | None — bonus | Medium — exit-code semantics need versioning |

---

## Appendix A -- Production-ready checklist (consolidated)

Reproduced from the supplementary audit (`ext-check-hi.md` reply 3, §F) for self-containment.
**Updated 2026-05-19: Gates 1-4 completed in Phase 1.5 index.ts rewrite.**

### Gate 1 -- Compiles cleanly with real SDK types
- [x] `import type { ExtensionAPI, ExtensionContext, ExtensionCommandContext }` from `@earendil-works/pi-coding-agent`
- [x] All `ctx: any` replaced with the right context type per call site
- [x] All `def: any` removed
- [x] `import { StringEnum } from "@earendil-works/pi-ai"` and used for `severityThreshold`
- [x] `*Details` types defined per tool, narrowed before returning
- [x] No unused `_signal` -- actually wired through helpers (basic: abort check at entry; full streaming = Phase 2)

### Gate 2 -- Correct tool contracts
- [x] All three tools have `label`
- [x] All three tools have `promptSnippet`
- [x] All three tools have `promptGuidelines` (each bullet names its tool)
- [x] All `parameters` fields have `description`
- [x] All error paths `throw new Error(...)`
- [ ] `prepareArguments` defined for any field expected to evolve _(low priority -- only needed when a parameter is renamed)_

### Gate 3 -- Output discipline
- [x] `analyse_session_log`: cap signals + recommendations; truncate text via `truncateHead`
- [x] `list_sessions`: cap `details.items`, expose `total`
- [x] `extract_reasoning_traces`: cap `details.traces`; honour `maxTraceLength`
- [x] All truncated outputs annotated using `formatSize`
- [x] `/log-traces` uses `pi.sendMessage` + `registerMessageRenderer` (not `notify`)

### Gate 4 -- Cancellation & path safety
- [x] `signal.aborted` checked at entry of each execute
- [ ] `signal` passed to `fs` streams and nested awaits _(full streaming = Phase 2)_
- [x] `sessionPath` strips a leading `@` and resolves against `ctx.cwd`

### Gate 5 -- Context discoverability
- [x] User-facing config path documented: `pi.registerFlag("log-analyst-severity", ...)`
- [x] `/log-analyse` injects summary via `pi.sendMessage({ deliverAs: "nextTurn" })`
- [x] `pi.registerMessageRenderer` wired for both message types
- [ ] Optional: `pi.setActiveTools` toggle commands for opt-in activation

### Gate 6 -- Concurrency hygiene
- [x] `withFileMutationQueue(absPath, ...)` around audit-file writes (output/findings.ts)
- [ ] Tool names namespaced to avoid future built-in collisions (`list_sessions` is still generic -- Phase 3)

### Gate 7 -- TUI polish
- [x] `renderResult` for all three tools (signals with severity colours, session list, trace preview when `expanded`)
- [x] `renderCall` headers using `theme.fg("toolTitle", ...)` for all three tools

### Gate 8 -- Forward compatibility (private extension -- reduced scope)
- [ ] Async factory -- only needed if startup disk IO is added; currently registerFlag handles config; skip
- [x] `*Details` types exported from `index.ts` for downstream `tool_result` middleware
- [ ] `prepareArguments` shim -- only needed on field rename; no planned renames; skip
- [ ] Snapshot tests per schema version -- not required for private listing; skip
- [ ] **`defineTool` migration** -- deferred from Phase 1.5 review. Three tools use raw `pi.registerTool({...})` object literals instead of the canonical `defineTool(...)` idiom from `examples/extensions/structured-output.ts`. Functionally equivalent; idiomatic style only. Migrate in next major refactor pass (~150 LoC structural change across `index.ts` renderers + tool defs).

---

## Appendix B — File map (current vs target)

```
pi-log-analyst/
├── ROADMAP.md                  ← (this file)
├── CHANGELOG.md                ← Phase 1.5: add, document every schema change
├── README.md                   ← Phase 2: user-facing docs
├── package.json                ← Phase 2: declare deps if any (typebox is provided)
├── index.ts                    ← Phase 1.5: rewrite per Gates 1–4
├── types.ts                    ← Phase 1.5: add *Details exports
├── analyse.ts                  ← Phase 1.5: signal threading; streaming reads
├── config.ts                   ← Phase 1.5: integrate with flags / file loader
├── context-windows.json        ← unchanged
├── signal-concerns.json        ← unchanged
├── detection/                  ← unchanged
├── ingestion/                  ← Phase 1.5: stream-based jsonl reader
├── output/                     ← Phase 1.5: temp+rename writes; collision handling
└── __tests__/                  ← Phase 2: schema-migration fixtures
    └── fixtures/
        ├── v1/
        ├── v2/
        └── v3/
```

---

_Maintainer note: when this roadmap is amended, bump the schema version in §1.4 and add a `CHANGELOG.md` entry. The audits in `ext-check-hi.md` and `ext-check-med.md` are the source of truth for current findings — keep them in sync with the Phase 1.5 checklist above._
