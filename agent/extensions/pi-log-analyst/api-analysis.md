# Watchlog 2026-05-15

Watched file: `C:\Users\DavidSant\watchers\ext-check-hi.md`

_09:32:54 — register_

---
_09:35:16 — register_

---
**09:42:25**

# check — hi tier

_Watcher file. Append instructions ending with the trigger token._



Read the pi extensions API documentation at:
  C:\Users\DavidSant\npm-global\node_modules\@earendil-works\pi-coding-agent\docs\extensions.md

Then thoroughly review the pi-log-analyst extension at:
  C:\Users\DavidSant\.pi\agent\extensions\pi-log-analyst\index.ts

Produce a comprehensive compliance assessment covering:
1. API signature correctness (registerTool, registerCommand, event handlers, etc.)
2. Required vs optional fields (label, promptSnippet, promptGuidelines, etc.)
3. Error handling approach (throwing vs returning errors)
4. Output truncation compliance
5. Type safety and imports
6. Tool parameter schema correctness (StringEnum vs Type.Union/Literal)
7. Any other API violations or best-practice gaps

Format as a detailed audit with:
- Sections for each issue (✅ compliant, ⚠️ gap, ❌ violation)
- Code examples showing current vs correct approach
- Severity levels and impact
- Specific line numbers and file paths
- Actionable remediation steps

Output as markdown suitable for documentation.

---
--- [reply-start]

@-

_Claude Opus 4.7_
_09:44 BST, 15 May 2026_

--- [reply-end]

---
--- [reply-start]

# pi-log-analyst — Extension API Compliance Audit

**Target:** `C:\Users\DavidSant\.pi\agent\extensions\pi-log-analyst\index.ts`
**Reference:** `C:\Users\DavidSant\npm-global\node_modules\@earendil-works\pi-coding-agent\docs\extensions.md`
**Scope:** Public extension entrypoint only (`index.ts`). Helpers in `analyse.ts`, `config.ts`, etc. are out of scope unless surfaced via the API.

Severity legend: **❌ Violation** (broken contract / will misbehave on real models or in production), **⚠️ Gap** (best-practice deviation, still functional), **✅ Compliant**.

---

## 1. SDK type imports — ❌ Violation (high)

**File:** `index.ts:10–16`

```ts
type ExtensionAPI = {
  registerTool: (def: any) => void;
  registerCommand: (name: string, def: any) => void;
};
```

The extension hand-rolls a local `ExtensionAPI` shape and types both the registration definitions and `ctx` as `any`. The comment justifies this with "avoid hard import of the SDK at module load (so tests can run without it)".

**Why this is wrong**
- The docs prescribe `import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";` (Quick Start, "Writing an Extension"). It is a **type-only import** — it is erased at runtime by jiti and does not affect test loadability.
- The hand-rolled shape silently masks every other API violation in this file (mis-named fields, missing `label`, wrong enum builder, wrong error signalling). All the other findings in this audit would have been caught at compile time with the real type.
- `ctx?.settings?.[...]` (see §8) only typechecks because `ctx` is `any`.

**Remediation**

```ts
import type { ExtensionAPI, ExtensionContext, ExtensionCommandContext } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) { ... }
```

If a runtime-free test environment is genuinely required, keep the import as `import type` — it produces no JS.

---

## 2. `registerTool` — missing `label` — ⚠️ Gap (medium)

**File:** `index.ts:28, 76, 96`

None of the three tools (`analyse_session_log`, `list_sessions`, `extract_reasoning_traces`) sets `label`. Every docs example sets `label` (Quick Start: `label: "Greet"`; Custom Tools: `label: "My Tool"`). It feeds the TUI tool-row header — without it the row title falls back to the bare `name` and looks unbranded.

**Remediation:** add e.g. `label: "Analyse Session Log"`, `"List Sessions"`, `"Extract Reasoning Traces"`.

---

## 3. `registerTool` — missing `promptSnippet` / `promptGuidelines` — ❌ Violation (high impact on usefulness)

**File:** all three tools.

Per the docs (`registerTool` section and "Custom Tools"):

> Use `promptSnippet` to opt a custom tool into a one-line entry in `Available tools`. **If omitted, custom tools are left out of that section.**
> Use `promptGuidelines` to add tool-specific bullets to the default system prompt `Guidelines` section.

**Effect:** As written, the LLM never sees these tools listed in its system prompt's `Available tools`. They are technically callable, but the model has no instruction to reach for them. In a brand-new session the analyst tools are effectively dead weight unless the user pastes the tool name into a prompt.

**Remediation (example for `analyse_session_log`)**

```ts
promptSnippet: "Analyse a pi .jsonl session log for quality signals and harness recommendations",
promptGuidelines: [
  "Use analyse_session_log when the user asks to review a past pi session, audit harness behaviour, or surface recurring tool-error patterns.",
  "Prefer sessionPath: 'current' when the user refers to 'this session' or 'the current run'.",
],
```

Note the docs explicitly warn: bullets are flat-appended to `Guidelines` with no tool-name prefix — each bullet **must name the tool** (don't write "Use this tool when…"). The example above complies.

---

## 4. Parameter schema — `Type.Union(Type.Literal…)` instead of `StringEnum` — ❌ Violation (high)

**File:** `index.ts:35–41`

```ts
severityThreshold: Type.Optional(
  Type.Union([
    Type.Literal("info"),
    Type.Literal("low"),
    Type.Literal("medium"),
    Type.Literal("high"),
  ])
),
```

The docs flag this exact pattern as a hard incompatibility:

> **Important:** Use `StringEnum` from `@earendil-works/pi-ai` for string enums. `Type.Union`/`Type.Literal` doesn't work with Google's API.

**Impact:** Tool will fail JSON-schema serialisation when the active provider is Gemini/Vertex (`gemini-*` models). On Anthropic / OpenAI it happens to work, so the bug is invisible until a user `/model`s into a Google model.

**Remediation**

```ts
import { StringEnum } from "@earendil-works/pi-ai";
// ...
severityThreshold: Type.Optional(StringEnum(["info", "low", "medium", "high"] as const)),
```

(`as const` is required — the docs example shows it.)

---

## 5. Error handling — returning instead of throwing — ❌ Violation (medium)

**File:** `index.ts:48–53` (`analyse_session_log`)

```ts
if (!sessionPath) {
  return {
    content: [{ type: "text", text: "Error: could not resolve session path." }],
    details: { error: "no-session-path" },
  };
}
```

Docs (`Custom Tools` → "Signaling errors"):

> To mark a tool execution as failed (sets `isError: true` on the result and reports it to the LLM), **throw** an error from `execute`. **Returning a value never sets the error flag** regardless of what properties you include in the return object.

**Impact:** The LLM sees a normal success-shaped tool result whose text begins with "Error:". It will not get the `isError: true` signal, so:
- The TUI renders it without the error styling.
- Downstream `tool_result` middleware (gates, retry logic, etc.) cannot branch on `isError`.
- The agent may continue as if the analysis succeeded.

There is also no try/catch around `analyseSessionLog(...)` itself — if the helper throws (corrupt jsonl, permission denied), the error will propagate, which is actually the *correct* behaviour but it's unintentional rather than designed.

**Remediation**

```ts
if (!sessionPath) {
  throw new Error("Could not resolve session path. Pass an absolute .jsonl path or 'current'.");
}
```

Apply the same pattern to any future failure modes (file not found, malformed jsonl, etc.).

---

## 6. Output truncation — completely absent — ❌ Violation (high)

**File:** `index.ts:54–73, 85–93, 105–113`

Docs (`Custom Tools` → "Output Truncation"):

> **Tools MUST truncate their output** to avoid overwhelming the LLM context. … built-in limit is **50KB** (~10k tokens) and **2000 lines**.

Specific offenders:

| Tool | Risk |
|---|---|
| `analyse_session_log` | `details: { result: out.result, jsonPath, mdPath }` — `result.signals` and `result.recommendations` are unbounded. A noisy session can easily produce hundreds of signals. |
| `list_sessions` | `details: { items }` is the **full** session list (only the text preview is sliced to 10). On a heavy user `items` could be hundreds of entries with previews. |
| `extract_reasoning_traces` | `details: out` returns every reasoning trace in the active branch. Long Opus runs frequently produce >50 KB of thinking text. The text content (`"${out.traces.length} trace(s) extracted."`) is fine; `details` is the offender. |

`details` is persisted in the session and re-sent to the LLM on every subsequent turn (it round-trips through tool results). Unbounded `details` is the same context-bloat hazard as unbounded `content`.

**Remediation**

```ts
import {
  truncateHead, truncateTail, formatSize,
  DEFAULT_MAX_BYTES, DEFAULT_MAX_LINES,
} from "@earendil-works/pi-coding-agent";

// Cap collections that go into `details`:
const cappedSignals = out.result.signals.slice(0, 200);
const cappedRecs = out.result.recommendations.slice(0, 100);

// Or, when emitting a long text body:
const tr = truncateTail(longText, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
let text = tr.content;
if (tr.truncated) {
  text += `\n\n[Truncated: ${tr.outputLines}/${tr.totalLines} lines, ${formatSize(tr.outputBytes)}/${formatSize(tr.totalBytes)}. Full file: ${out.mdPath}]`;
}
```

For `extract_reasoning_traces`, truncate per-trace text to `params.maxTraceLength` (already a documented param — wire it up via the helper) and cap `traces.length`.

---

## 7. `signal` not honoured — ⚠️ Gap (medium)

**File:** every `execute(_id, params, _signal, _onUpdate, ctx)` — `_signal` underscored = unused.

Docs `Custom Tools` "Tool Definition":

```ts
async execute(toolCallId, params, signal, onUpdate, ctx) {
  if (signal?.aborted) return { content: [{ type: "text", text: "Cancelled" }] };
  ...
}
```

Reading and parsing a multi-MB `.jsonl` is exactly the kind of operation Esc should be able to interrupt. As written, hitting Esc during `analyse_session_log` lets the read continue to completion and just discards the result.

**Remediation:** thread `signal` into `analyseSessionLog`, `listSessions`, `extractReasoningTraces` and pass it to any `fs.readFile` / stream consumers (`{ signal }`). Check `signal.aborted` between phases.

---

## 8. Phantom config API — `ctx.settings` does not exist — ❌ Violation (high)

**File:** `index.ts:18–22`

```ts
function resolveConfig(ctx: any): AnalystConfig {
  const overrides = ctx?.settings?.["pi-log-analyst"] as Partial<AnalystConfig> | undefined;
  return mergeConfig(defaultConfig(), overrides);
}
```

`ExtensionContext` (per docs `ExtensionContext` section) exposes: `ui`, `hasUI`, `cwd`, `sessionManager`, `modelRegistry`, `model`, `signal`, plus the `is*/abort/shutdown/getContextUsage/compact/getSystemPrompt` helpers. **There is no `ctx.settings`.** The optional-chained access silently yields `undefined`, so `overrides` is always `undefined` and **user config is never honoured**. The only reason this didn't crash testing is the `?.` chain and `any` typing.

This is the textbook case for finding §1: a real `ExtensionContext` import would have made `ctx.settings` a TypeScript error.

**Remediation options** (pick one):

1. **CLI flag** (docs: `pi.registerFlag` + `pi.getFlag`):

   ```ts
   pi.registerFlag("log-analyst-severity", { type: "string", default: "low" });
   const sev = pi.getFlag("log-analyst-severity");
   ```

2. **Settings file** read once in the factory:

   ```ts
   import { readFile } from "node:fs/promises";
   import { join } from "node:path";
   const cfgPath = join(process.env.USERPROFILE ?? "", ".pi/pi-log-analyst.json");
   let userCfg: Partial<AnalystConfig> = {};
   try { userCfg = JSON.parse(await readFile(cfgPath, "utf8")); } catch {}
   ```

3. **Persist via `pi.appendEntry`** if the config should be session-scoped (less appropriate here).

The `severityThreshold` param override (`index.ts:46`) does work since it reads from `params`, so per-call overrides function — only the persistent default is broken.

---

## 9. `ctx.ui.notify` misused for long-form output — ⚠️ Gap (medium)

**File:** `index.ts:130` (`/log-traces` command)

```ts
ctx.ui.notify(text || "No reasoning traces found.", "info");
```

`text` here is the **concatenation of every reasoning trace** in the session — potentially tens of KB of multi-line content. `ui.notify` is a transient toast intended for short status strings ("Done!", "Saved 3 files"). The TUI will either truncate it visually or render a wall of text that immediately scrolls away.

**Remediation:** for multi-line review output, prefer:

- `await ctx.ui.editor("Reasoning traces", text)` — opens a scrollable editor view.
- `ctx.ui.custom(...)` with a scrollable `Text`/`Container` for richer UX.
- `pi.sendMessage({ customType: "log-analyst-traces", content: text, display: true })` paired with `pi.registerMessageRenderer` so the traces become a real, persistent message in the conversation.

The same critique applies, less severely, to `/log-analyse`'s notify (a 4-line summary is fine for `notify`).

---

## 10. `details` shape — undocumented contract — ⚠️ Gap (low)

**File:** `index.ts:67, 88, 109`

`details` is freely shaped (`{ result, jsonPath, mdPath }`, `{ items }`, `out`). The docs do not require a typed details for *new* custom tools (only when **overriding** built-ins must shapes match exactly), so this is not a violation. However:

- Without a stable shape, future `tool_result` middleware / `renderResult` implementations have nothing to bind against.
- `extract_reasoning_traces` returns `details: out` — whatever the helper returns leaks into session storage. Helper signature drift will silently change the on-disk session contract.

**Remediation:** declare and export a `*Details` type per tool, narrow `out` to that shape before returning.

---

## 11. Command handler arg typing — ⚠️ Gap (low)

**File:** `index.ts:118, 127`

```ts
handler: async (_args: string, ctx: any) => { ... }
```

`ctx` in command handlers is `ExtensionCommandContext` (extends `ExtensionContext` with `waitForIdle`, `newSession`, `fork`, `navigateTree`, `switchSession`, `reload`). Typing it `any` blocks autocompletion and hides legitimate uses (e.g. `ctx.waitForIdle()` before mutating session state in `/log-analyse`).

**Remediation:** `import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent"` and apply.

---

## 12. Module-relative `.ts` imports — ✅ Compliant

```ts
import { defaultConfig, mergeConfig } from "./config.ts";
import { analyseSessionLog, listSessions, extractReasoningTraces } from "./analyse.ts";
import type { AnalystConfig } from "./types.ts";
```

pi loads extensions through jiti, which accepts explicit `.ts` extensions. The directory layout (`pi-log-analyst/index.ts`) matches the docs' "Directory with index.ts" pattern. ✅

---

## 13. Factory signature & event subscriptions — ✅ Compliant

`export default function (pi: ExtensionAPI) {...}` — matches docs. Sync factory is fine; the comment correctly notes that no lifecycle events are subscribed in Phase 1.

If `resolveConfig` were converted to read a config file (Remediation 8.2), promote the factory to `export default async function (pi)` and `await` the read — pi waits for the factory before `session_start`.

---

## 14. Tool name conventions — ✅ Compliant

`analyse_session_log`, `list_sessions`, `extract_reasoning_traces` — snake_case, consistent with built-ins (`read`, `bash`, `edit`). ✅

---

## 15. `prepareArguments`, `renderCall`, `renderResult` — not provided — ✅ Acceptable

All optional. No need for a compatibility shim on a brand-new tool. Custom rendering would be a polish item for later phases.

---

## Summary table

| # | Area | Severity | Status |
|---|---|---|---|
| 1 | SDK type imports | High | ❌ |
| 2 | Missing `label` | Medium | ⚠️ |
| 3 | Missing `promptSnippet`/`promptGuidelines` | High (LLM discoverability) | ❌ |
| 4 | `Type.Union`/`Literal` instead of `StringEnum` | High (Google models break) | ❌ |
| 5 | Error returned instead of thrown | Medium | ❌ |
| 6 | No output truncation | High (context bloat) | ❌ |
| 7 | `signal` not honoured | Medium | ⚠️ |
| 8 | `ctx.settings` is a phantom API | High (config silently ignored) | ❌ |
| 9 | `ui.notify` misused for long output | Medium | ⚠️ |
| 10 | Untyped `details` | Low | ⚠️ |
| 11 | `ctx: any` in commands | Low | ⚠️ |
| 12 | `.ts` imports + dir layout | — | ✅ |
| 13 | Factory shape | — | ✅ |
| 14 | Tool naming | — | ✅ |
| 15 | Optional renderers omitted | — | ✅ (acceptable) |

## Recommended remediation order

1. **Replace the local `ExtensionAPI` shim with the real `import type` from `@earendil-works/pi-coding-agent`** (#1). This will surface several other findings as compile errors before you fix them.
2. **Switch `severityThreshold` to `StringEnum`** (#4) — silent breakage on Google models.
3. **Throw on errors** (#5) and **add `try/catch` around helper calls** that should report to the LLM rather than crash the agent loop.
4. **Add `promptSnippet` + tool-named `promptGuidelines`** (#3) — until then the LLM can't see the tools.
5. **Replace `ctx.settings` with `pi.registerFlag` or a config file read in the (now async) factory** (#8).
6. **Add output truncation** to all three tools, including `details` collection caps (#6).
7. **Thread `signal` through the helpers** (#7).
8. **Switch `/log-traces` from `notify` to `ui.editor` or a custom message renderer** (#9).
9. Cosmetic: add `label`, type command `ctx`, define `*Details` types.

_Claude Opus 4.7_
_09:47 BST, 15 May 2026_
_Files edited: (none)_

--- [reply-end]

---
**09:48:16**

Please review the analysis already present in C:\Users\DavidSant\watchers\ext-check-med.md

Then check if there are any additional compliance gaps, best practices, or API violations in the pi-log-analyst extension that were not covered in that analysis.

Produce a supplementary audit focusing on:
1. Any gaps or oversights in the med tier analysis
2. Additional best-practice recommendations from the extensions API docs
3. Interactions between multiple issues (e.g., how missing metadata affects LLM guidance)
4. Real-world impact assessment (what could break or behave unexpectedly)
5. Priority ranking of all issues combined
6. A consolidated "production-ready checklist" for the extension

Format the response to complement and extend the med tier analysis, not duplicate it. Reference specific sections from ext-check-med.md where relevant.

---
--- [reply-start]

# pi-log-analyst — Supplementary Audit (hi tier)

This is a **supplement** to the med-tier audit above and to the prior hi-tier audit in `ext-check-hi.md`. It does not re-state findings already covered there; instead it (a) flags items the med tier missed, (b) adds new findings neither audit caught, (c) maps interactions between findings, and (d) produces a consolidated, prioritised checklist.

Cross-references: `[med §X]` = section X in the med-tier reply above. `[hi §X]` = section X in the prior hi-tier audit (Opus, in this file).

---

## A. Gaps in med-tier coverage

### A1. `promptGuidelines` was not called out — only `promptSnippet`
**Med coverage:** Gap 2 covers `promptSnippet` only.
**What's missing:** `pi.registerTool` accepts both `promptSnippet` (one-liner in `Available tools`) and `promptGuidelines` (bullets appended to the system prompt's `Guidelines` section while the tool is active). They are different sections and serve different purposes:

- `promptSnippet` answers "**does this tool exist?**"
- `promptGuidelines` answers "**when should I reach for it?**"

A tool with `promptSnippet` but no `promptGuidelines` will be visible but un-prompted — the LLM sees the name but has no behavioural instruction. For an analyst tool that is **specifically** intended to be invoked when the user asks for harness/quality review, the guideline is what makes the tool reliably triggered.

**Docs trap to highlight:** Guidelines are flat-appended with no tool-name grouping. Each bullet must literally name the tool ("Use analyse_session_log when…"), not "this tool". The med-tier remediation as written would still be correct because it doesn't recommend guidelines at all — but anyone implementing the fix needs the warning. Covered in `[hi §3]`.

### A2. Output truncation scope was understated
**Med coverage:** Gap 4 caps `list_sessions.details.items`.
**What's missing:** The **other two** tools have the same defect:

- `analyse_session_log` returns `details: { result: out.result, ... }` where `result.signals` and `result.recommendations` are unbounded collections. A noisy session can produce hundreds of each.
- `extract_reasoning_traces` returns `details: out` verbatim — every reasoning trace text in the active branch. Long reasoning runs routinely cross 50 KB.

The docs export `truncateHead`, `truncateTail`, `truncateLine`, `formatSize`, `DEFAULT_MAX_BYTES` (50 KB), and `DEFAULT_MAX_LINES` (2000) **specifically** for this. Covered in `[hi §6]`.

**Why this matters more than it sounds:** `details` is persisted in the session file and re-serialised into LLM context on every subsequent turn (it lives in the `toolResult` entry). Unbounded `details` is **worse** than unbounded `content`, because `content` only impacts the turn it appears in, while `details` keeps inflating the prompt forever (until `/compact`).

### A3. `signal` (cancellation) not honoured
**Med coverage:** absent.
**What's missing:** All three `execute` callbacks underscore `_signal: any` and never check it. Reading and parsing a multi-MB `.jsonl` is the canonical use case for honouring `AbortSignal` — Esc should kill it. As written, Esc cancels the LLM's reaction to the tool but the tool itself runs to completion. Covered in `[hi §7]`.

### A4. Command-handler `ctx` is `ExtensionCommandContext`, not `ExtensionContext`
**Med coverage:** notes typing should not be `any` (Violation 4) but only mentions `ExtensionContext`.
**What's missing:** Command handlers receive a strictly broader type:

```ts
import type { ExtensionCommandContext } from "@earendil-works/pi-coding-agent";
```

This unlocks `ctx.waitForIdle()`, `ctx.newSession()`, `ctx.fork()`, `ctx.navigateTree()`, `ctx.switchSession()`, `ctx.reload()` — none available on the event-handler `ExtensionContext`. Relevant if the analyst ever wants to e.g. open a fresh session pre-loaded with the audit findings (`ctx.newSession({ setup: ... })`), which is a natural Phase-2 feature. Covered in `[hi §11]`.

### A5. `details` contract drift on `extract_reasoning_traces`
**Med coverage:** absent.
**What's missing:** `details: out` returns whatever the helper returns — no narrowing. If `extractReasoningTraces`'s shape changes (e.g., adding a new field), the new field silently joins the on-disk session record, which is a quietly-evolving public contract. Covered in `[hi §10]`.

### A6. Sync factory blocks future async config loading
**Med coverage:** Violation 3 recommends config alternatives but doesn't note the factory shape.
**What's missing:** If remediation 8.2 (read JSON config from disk) is chosen, the factory must become async (`export default async function (pi)`). Per the docs, pi awaits async factories before `session_start` and before `pi.registerProvider` flushes — so model lists and config are guaranteed available at startup. Worth flagging as part of the same fix.

---

## B. Additional findings neither audit caught

### B1. Parameter `description` strings are inconsistent — ⚠️ Low
- `analyse_session_log.sessionPath` has a description ✅
- `analyse_session_log.severityThreshold` has none
- `list_sessions.all`, `list_sessions.limit` — none
- `extract_reasoning_traces.sessionPath`, `.includeMetadata`, `.maxTraceLength` — none

Tool parameter schemas are surfaced to the LLM. Without descriptions the model has to guess from the name. `maxTraceLength` is especially ambiguous (chars? tokens? lines?). Add `Type.Number({ description: "Max characters per trace; longer traces are truncated." })` etc.

### B2. No path normalisation for `sessionPath` — ⚠️ Medium
The doc warns about model-quality issues:

> Some models are idiots and include the `@` prefix in tool path arguments. Built-in tools strip a leading `@` before resolving paths. **If your custom tool accepts a path, normalize a leading `@` as well.**

`analyse_session_log` and `extract_reasoning_traces` both accept paths and do **no** normalisation. They also don't resolve relative paths against `ctx.cwd`. Real-world failure mode: `sessionPath: "@C:\\..."` (some models insert `@`) or `sessionPath: "session.jsonl"` (relative — silently fails or reads wrong file).

**Remediation:**
```ts
import { resolve } from "node:path";
let p: string = params.sessionPath.replace(/^@/, "");
if (p !== "current") p = resolve(ctx.cwd, p);
```

### B3. Result rendering falls back to text — ⚠️ Medium UX
Neither tool defines `renderCall` / `renderResult`. Per docs, the fallback for `renderResult` is "raw text from `content`". Since `content` is just a 4-line summary, the rich data (signals, recommendations, file paths) is **invisible in the TUI** unless the user opens the underlying `mdPath` file manually. For a tool whose explicit purpose is human review, this matters.

Minimal `renderResult` would let `expanded` reveal e.g. the top N high-severity signals. Acceptable to defer to Phase 2, but should be on the roadmap, not silently absent.

### B4. `/log-analyse` notifies but doesn't surface to the LLM — ⚠️ Medium
The slash command runs the analysis and calls `ctx.ui.notify(summary, "info")`. The findings never enter the conversation, so the LLM cannot reason about them in the same turn. A user typing `/log-analyse` and then immediately asking "what should I fix?" gets a model that has no idea anything was analysed.

**Remediation:** combine `ui.notify` for the toast with `pi.sendMessage(...)` to inject the summary as a custom message:
```ts
pi.sendMessage({
  customType: "log-analyst-summary",
  content: summary,
  display: true,
  details: { result: out.result },
}, { triggerTurn: false, deliverAs: "nextTurn" });
```
Then register a `pi.registerMessageRenderer("log-analyst-summary", ...)`. This makes the analysis a real, visible, model-readable message.

### B5. `pi.setActiveTools` not used to gate background tools — ℹ️ Optional
All three tools live in the system prompt at all times, consuming token budget on **every** turn — even sessions that never invoke them. For an extension whose tools are session-rare, the canonical pattern is a slash command that toggles them on:

```ts
pi.registerCommand("log-analyst-on", {
  description: "Activate the log-analyst tools for this session",
  handler: (_a, _ctx) => pi.setActiveTools([...pi.getActiveTools().map(t => t.name), "analyse_session_log", "list_sessions", "extract_reasoning_traces"]),
});
```
Worth considering once `promptSnippet` + `promptGuidelines` are added (the more verbose the prompt, the more this matters).

### B6. `analyseSessionLog` writes files but no `withFileMutationQueue` — ⚠️ Low
The tool writes `jsonPath` and `mdPath`. If the user simultaneously runs `edit` or `write` against those paths in the same assistant turn, a write race is possible. Per docs, custom tools that mutate files should participate in the per-file queue. The risk here is genuinely low (the analyst writes to per-run derived paths), but the contract is documented, and it costs ~5 lines:

```ts
import { withFileMutationQueue } from "@earendil-works/pi-coding-agent";
// ...
return withFileMutationQueue(jsonPath, () => ...);
```

### B7. No `prepareArguments` migration shim — ℹ️ Forward-looking
Once the API surface is more than Phase 1 MVP, schema changes will break old session resumption. Docs prescribe `prepareArguments(args)` for backward compat. Not a current bug; flag for the schema-stability gate before the extension ships externally.

### B8. Tool name `list_sessions` is generic — ⚠️ Low (collision risk)
`list_sessions` is the kind of name pi might ship as a built-in. If it does, the extension would silently override it (the docs say overrides are allowed but the TUI shows a warning). Defensive prefix recommendation: `pi_log_list_sessions` or namespace the trio (`log_analyst_list`, `log_analyst_extract_traces`, `log_analyst_audit`).

---

## C. Interaction analysis (where multiple gaps compound)

| Combination | Compounded effect |
|---|---|
| `[med §1 StringEnum]` + `[med Violation 4 ExtensionAPI stub]` | Cause→effect. The stub typing is *why* the StringEnum mistake survived to runtime. Fixing only StringEnum without fixing the type stub means the next enum (or other Google-specific schema mistake) recurs unnoticed. |
| `[A1 promptGuidelines]` + `[B3 no renderResult]` + `[B4 /log-analyse silent]` | The model isn't prompted to invoke the tools, the TUI doesn't surface their output, and the slash command's results never reach the LLM. End-to-end: even when the extension is *technically* loaded, **users have no path to see or act on the analysis** without manually opening `out.mdPath`. The extension is effectively dormant. |
| `[med Violation 3 ctx.settings]` + `[A6 sync factory]` | Fixing ctx.settings forces the factory to become async (option 8.2 in `[hi §8]`), which in turn means any later extension wanting synchronous access during factory load (e.g. `pi.registerProvider`) needs to be re-ordered. Plan both at once. |
| `[A2 details bloat]` + `[A5 details contract drift]` | `extract_reasoning_traces` returns the raw helper output as `details`. As traces grow and the helper shape evolves, both the prompt size *and* the on-disk session schema drift. A single typed projection step (e.g. `{ traces: traces.slice(0, 50).map(narrow) }`) fixes both at once. |
| `[B2 path normalisation]` + `[med Violation 2 throw vs return]` | Until throw-on-error is fixed, an `@`-prefixed path that yields a "file not found" buried inside helper code may surface as a normal-looking tool result. Both fixes are needed before path-related errors will be visible to the LLM. |

---

## D. Real-world impact scenarios

| Scenario | Triggers | What the user sees |
|---|---|---|
| **User switches to Gemini** mid-session and runs `/analyse_session_log severityThreshold=high` | `[med §1]` | Provider serialiser rejects the schema; tool errors out with a stack-trace style message at the provider layer. Confusing because it works on Anthropic. |
| **User config never applied** | `[med Violation 3]` | User edits `~/.pi/settings.json` with `pi-log-analyst.severityThreshold = "high"`, restarts, sees `low` everything. No error, no warning. |
| **Long-running analysis can't be cancelled** | `[A3]` | Esc during analysis of a 50 MB session log appears to do nothing for 30+ seconds. User thinks pi is hung. |
| **Sessions accumulate `details` cruft** | `[A2 + med Gap 4]` | After 20 turns of using `extract_reasoning_traces` iteratively, `/compact` fires unexpectedly, or context-window warnings appear. Root cause is invisible because the *visible* `content` looks small. |
| **Slash command findings vanish** | `[B4]` | `/log-analyse` → toast appears for 2 sec → user types "fix the top issue" → model has no context, asks "what issue?" |
| **Path with `@` from a sloppy LLM** | `[B2]` | Tool throws `ENOENT @C:\Users\...`. With `[med Violation 2]` unfixed the LLM sees a faux-success and proceeds. |

---

## E. Consolidated priority ranking (both audits + supplement)

Ranked by (severity × likelihood × blast radius). Items are tagged with their origin: `M` = med, `H` = prior hi, `S` = this supplement.

| Rank | Item | Origin | Why this rank |
|---|---|---|---|
| 1 | Replace local `ExtensionAPI` stub with `import type` | M Violation 4 / H §1 | **Meta-fix.** Surfaces 4–5 other findings as compile errors. Lowest cost, highest leverage. |
| 2 | `Type.Union(Literal)` → `StringEnum` | M Violation 1 / H §4 | Silent breakage on Google models. Two-line fix. |
| 3 | `throw` instead of `return { content: "Error: ..." }` | M Violation 2 / H §5 | Silent error masking; affects `isError` propagation everywhere downstream. |
| 4 | Replace `ctx.settings` with `pi.registerFlag` or async-factory file read | M Violation 3 / H §8 | Whole config feature is dead until fixed. Pair with the async-factory change (S A6). |
| 5 | Add `promptGuidelines` (in addition to `promptSnippet`) on all three tools | S A1 / H §3 | Without this, tools are visible but un-prompted — the model rarely invokes them. |
| 6 | Add `promptSnippet` on all three tools | M Gap 2 | Combined with rank 5 makes the tools genuinely usable. |
| 7 | Truncate output + cap `details` collections in **all three** tools | S A2 / H §6 / M Gap 4 | Med only caught one of three offenders. Use SDK-exported helpers. |
| 8 | Path normalisation (`@` strip, `resolve(ctx.cwd, ...)`) | S B2 | Only blocks tool failures from sloppy LLMs and relative paths, but cheap to add. |
| 9 | Honour `ctx.signal` for cancellation | H §7 / S A3 | UX bug; matters most for large sessions. |
| 10 | `/log-analyse` should `pi.sendMessage` the summary, not just notify | S B4 | Closes the loop between command and LLM-reachable context. |
| 11 | Use `ExtensionCommandContext` typing in command handlers | H §11 / S A4 | Unlocks future `newSession`/`fork` flows. |
| 12 | Add `label` to all three tools | M Gap 1 / H §2 | Cosmetic but trivial. |
| 13 | Add parameter `description` strings everywhere | S B1 | Helps the LLM pick correct values for `maxTraceLength` etc. |
| 14 | Define and narrow `*Details` types per tool (especially `extract_reasoning_traces`) | H §10 / S A5 | Prevents on-disk session-format drift. |
| 15 | Replace `ui.notify` with `ui.editor` / custom message renderer in `/log-traces` | M Gap 3 / H §9 | Functionally broken for non-trivial traces. |
| 16 | Minimal `renderResult` for in-TUI signal preview | S B3 | UX polish; defer to Phase 2 if needed. |
| 17 | `withFileMutationQueue` around audit-file writes | S B6 | Defensive; risk genuinely low. |
| 18 | Activation toggles via `pi.setActiveTools` | S B5 | Optional; useful once prompts grow. |
| 19 | Namespace tool names to avoid collision (`list_sessions` is generic) | S B8 | Forward-looking. |
| 20 | `prepareArguments` migration shim | S B7 | Only needed once the schema is treated as a public contract. |

---

## F. Production-ready checklist

A merge of all three audits, organised by gate.

### Gate 1 — Compiles cleanly with real SDK types
- [ ] `import type { ExtensionAPI, ExtensionContext, ExtensionCommandContext } from "@earendil-works/pi-coding-agent"`
- [ ] All `ctx: any` replaced with `ExtensionContext` / `ExtensionCommandContext`
- [ ] All `def: any` removed
- [ ] `import { StringEnum } from "@earendil-works/pi-ai"` and used for `severityThreshold`
- [ ] Define `*Details` type per tool, narrow before returning
- [ ] No unused `_signal` — actually wired through helpers

### Gate 2 — Correct tool contracts
- [ ] All three tools have `label`
- [ ] All three tools have `promptSnippet`
- [ ] All three tools have `promptGuidelines` (each bullet names its tool)
- [ ] All `parameters` fields have `description`
- [ ] All error paths `throw new Error(...)` rather than returning error-shaped success
- [ ] Helper calls wrapped in `try/catch` only where the failure should report to the LLM (otherwise let it propagate)
- [ ] `prepareArguments` defined for any field expected to evolve

### Gate 3 — Output discipline
- [ ] `analyse_session_log`: cap `details.result.signals` and `.recommendations`; truncate `content` text via `truncateTail`
- [ ] `list_sessions`: cap `details.items` (e.g. `params.limit ?? 50`), expose `total`
- [ ] `extract_reasoning_traces`: cap `details.traces` length; honour `maxTraceLength` per-trace
- [ ] All truncated outputs annotate the truncation (`[Truncated: N/M lines, X/Y bytes. Full: <path>]`) using `formatSize`
- [ ] `/log-traces` uses `ctx.ui.editor` or a registered message renderer instead of `ctx.ui.notify`

### Gate 4 — Cancellation & path safety
- [ ] `signal.aborted` checked at phase boundaries in helpers
- [ ] `signal` passed to `fs.readFile`, streams, and any nested awaits
- [ ] `sessionPath` strips a leading `@`
- [ ] Relative `sessionPath` resolved via `resolve(ctx.cwd, ...)`

### Gate 5 — Context discoverability
- [ ] User-facing config path documented (flag or settings file), with a sample
- [ ] `/log-analyse` injects the summary into the conversation via `pi.sendMessage` (`deliverAs: "nextTurn"`) so the LLM can act on it
- [ ] `pi.registerMessageRenderer` wired for any custom messages produced
- [ ] Optional: `pi.setActiveTools` toggle commands for opt-in activation

### Gate 6 — Concurrency hygiene
- [ ] `withFileMutationQueue(absPath, ...)` around audit-file writes
- [ ] Tool names namespaced enough to avoid future built-in collisions

### Gate 7 — TUI polish (Phase 2 acceptable)
- [ ] `renderResult` for `analyse_session_log` showing top signals when `expanded`
- [ ] `renderCall` headers using `theme.fg("toolTitle", ...)` for consistency

### Gate 8 — Forward compatibility
- [ ] Async factory if any startup IO is needed
- [ ] `*Details` types exported for downstream `tool_result` middleware
- [ ] `prepareArguments` shim once any schema is renamed

Anything in Gates 1–4 should be considered blocking for a public release. Gates 5–6 are quality-of-life. Gates 7–8 can defer.

_Claude Opus 4.7_
_09:51 BST, 15 May 2026_
_Files edited: (none)_

--- [reply-end]