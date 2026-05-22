# pi-log-analyst — post-hoc session analysis

Analyse completed pi `.jsonl` session files for quality signals, harness anti-patterns, and improvement recommendations.

**Counterpart to `turn-scorer`:** `turn-scorer` flags live turns _in-session_ as they happen. `pi-log-analyst` analyses completed `.jsonl` session files _post-hoc_, producing structured audit reports and feeding the `consolidate-harness` batch workflow.

---

## Install

The extension is at `~/.pi/agent/extensions/pi-log-analyst/index.ts`. Pi auto-loads all extensions in `~/.pi/agent/extensions/` on startup. No additional installation needed.

To limit the minimum severity reported:

```bash
pi --log-analyst-severity high   # only high-severity signals
pi --log-analyst-severity medium # medium and high
pi                               # default: low (all signals except info)
```

---

## Tools

| Tool | Purpose |
|---|---|
| `analyse_session_log` | Analyse a `.jsonl` session file for signals and recommendations |
| `list_sessions` | Discover available session files (paths, timestamps, previews) |
| `extract_reasoning_traces` | Extract thinking/reasoning blocks from a session |

---

### `analyse_session_log`

**Parameters:**

| Parameter | Type | Default | Description |
|---|---|---|---|
| `sessionPath` | string | — | Absolute path to a `.jsonl` file, or `'current'` for the active session |
| `severityThreshold` | `info \| low \| medium \| high` | `--log-analyst-severity` flag | Minimum severity to include |

**When the LLM uses it:** When asked to review a past session, audit harness behaviour, surface tool-error patterns, or understand why a session went wrong.

**Example invocations:**
```
Analyse this session for quality signals.
→ analyse_session_log(sessionPath: "current")

What went wrong in the session from this morning?
→ list_sessions() → analyse_session_log(sessionPath: "<path from list>")

Show me only high-severity issues.
→ analyse_session_log(sessionPath: "current", severityThreshold: "high")
```

---

### `list_sessions`

**Parameters:**

| Parameter | Type | Default | Description |
|---|---|---|---|
| `all` | boolean | `false` | List sessions from all projects (not just current CWD) |
| `limit` | number | 50 | Maximum sessions to return (hard cap at 50) |

**When the LLM uses it:** To discover available session files before running `analyse_session_log`.

**Example invocations:**
```
Which sessions are available for this project?
→ list_sessions()

Show me all recent sessions across all projects.
→ list_sessions(all: true)
```

---

### `extract_reasoning_traces`

**Parameters:**

| Parameter | Type | Default | Description |
|---|---|---|---|
| `sessionPath` | string | — | Absolute path to a `.jsonl` session file |
| `includeMetadata` | boolean | `true` | Include model, thinkingLevel, turnIndex metadata per trace |
| `maxTraceLength` | number | `10000` | Max characters per individual trace (longer traces are truncated) |

**When the LLM uses it:** When asked to inspect the model's thinking process, or when debugging unexpected reasoning patterns or decisions.

**Example invocations:**
```
Extract the reasoning traces from the current session.
→ extract_reasoning_traces(sessionPath: "current")

Show me only the trace text, no metadata.
→ extract_reasoning_traces(sessionPath: "<path>", includeMetadata: false)
```

---

## Slash commands

Two slash commands inject analysis directly into the conversation as context the LLM can act on:

| Command | Effect |
|---|---|
| `/log-analyse` | Analyse the current session and inject a summary into the next turn |
| `/log-traces` | Extract reasoning traces and inject them into the next turn |

Both commands use `pi.sendMessage({ deliverAs: "nextTurn" })`, so the analysis becomes part of the conversation context. The LLM receives it as a structured message and can immediately reason about the findings, suggest fixes, or ask follow-up questions — without you having to copy-paste tool output.

---

## Flag: `--log-analyst-severity`

Controls the minimum severity threshold for all tools. Applies session-wide unless overridden per tool call.

| Value | Signals included |
|---|---|
| `info` | Everything (most verbose) |
| `low` | Low, medium, high — **default** |
| `medium` | Medium and high only |
| `high` | High only (least verbose) |

Default: `low`. Override per tool call via the `severityThreshold` parameter.

---

## Output

### Audit files

On each `analyse_session_log` call, two audit files are written:

```
~/.pi/agent/log-analysis/
  <sessionId>-<timestamp>.json   ← machine-readable (AnalyseDetails shape)
  <sessionId>-<timestamp>.md     ← human-readable summary
```

The output directory is configurable via `cfg.outputDir` (see `config.ts → defaultConfig()`). The resolved paths are returned as `details.paths.json` and `details.paths.md`.

> **⚠ No rotation or GC.** Audit files accumulate indefinitely. Review `~/.pi/agent/log-analysis/` periodically and delete old files. A `--log-analyst-keep-last N` flag is planned for v0.2.

### In-conversation Details types

All three tools return a typed `details` object alongside the text content. These are the exported types (all `schemaVersion: 1`):

| Type | Tool |
|---|---|
| `AnalyseDetails` | `analyse_session_log` |
| `ListSessionsDetails` | `list_sessions` |
| `ExtractTracesDetails` | `extract_reasoning_traces` |

Import from `index.ts` for downstream `tool_result` middleware. Field definitions are in `index.ts`; don't rely on the shape beyond `schemaVersion: 1` without checking the source.

---

## Integration with `consolidate-harness`

The `consolidate-harness` role (UC1a) calls `analyse_session_log` on each new session JSONL in its Gather phase, reading `AnalyseDetails` from the `tool_result` to cluster signals by area. This is a live integration — the role instructions in `~/.pi/agent/roles/consolidate-harness.md` spell out the exact invocation contract (see Phase 2, Step 1-N).

Turn-level evidence from `turn-scorer`'s `flagged-turns/` directory also feeds `consolidate-harness` Phase 2, complementing the full-session signals from `analyse_session_log`.

---

## Truncation and caps

Details objects are bounded; full signal lists are on disk.

| Cap | Limit | What it bounds |
|---|---|---|
| Signals | 200 | `details.signals` array |
| Recommendations | 100 | `details.recommendations` array |
| Traces | 50 | `details.traces` array |
| Text content | `DEFAULT_MAX_BYTES` | Inline text in the tool result |

When any cap is hit, `details.truncated` is `true`. Read the `.md` audit file for the full output.

---

## Developer: tuning `signal-concerns.json`

`signal-concerns.json` is a flat map from signal ID to concern category. It drives which signals generate recommendations.

**Actual shape:**
```json
{
  "ERR_TOOL_FAILURE":       "tool-resilience",
  "BASH_ERROR_EXIT":        "tool-resilience",
  "CONTEXT_NEAR_LIMIT":     "context-management",
  "LOOP_TOOL_REPEAT":       "loop-recovery",
  "THINKING_OFF":           "reasoning-quality"
}
```

The key is a signal ID (matches `Signal.id`). The value is a concern category name used to group recommendations.

> **⚠ Important:** If you edit this file, malformed JSON causes the extension to fail to load (loud throw at module-load time, with a descriptive error mentioning `signal-concerns.json`). Validate JSON syntax before restarting pi (`jq . signal-concerns.json` or any linter). A missing file is treated the same as a malformed one — both fail loudly rather than silently disabling recommendations.

Detection rules are in `detection/` (one module per category: `error.ts`, `loop.ts`, `context.ts`). Each exports a `run(session, config)` function returning `Signal[]`. They are composed by `detection/index.ts`.

---

## Known limitations

- **Sync factory + per-call JSON IO**: the extension registers synchronously and writes findings JSON on each tool call. Cheap for single-file analysis; may be noticeable at very high call frequency. Async factory is deferred to v0.2 (only needed if startup disk IO is added).
- **No streaming JSONL read**: large session files are buffered to memory. Phase 2 work.
- **`list_sessions` is a generic tool name**: if pi ships a built-in `list_sessions`, this extension's registration will collide. There is no mitigation today. ROADMAP §8.5 plans namespaced aliases (`log_analyst_list_sessions` etc.) for v0.2; until then, monitor pi release notes.
- **Gate 8 scoped down for private listing**: no async factory, no schema-migration fixtures in `__tests__/fixtures/`. If this extension is ever submitted for public listing, those are blockers (see ROADMAP §8).

---

## Audit reconciliation

The ROADMAP references `ext-check-hi.md` and `ext-check-med.md` audits as the historical source of findings. Those audits describe the **pre-fix** state (before Gates 1–7 were applied) and are now partially stale. **Do not use them as a current status reference.** Use ROADMAP Appendix A (the gate checklist) for the current implementation status — it is kept up to date as gates are closed.
