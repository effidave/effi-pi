# wp — Watcher Project pi extension

Phase 0 + Phase 1 MVP of the file-watcher extension.

**Canonical plan**: [`PLAN.md`](./PLAN.md) — read this before changing the extension. Mirror at `C:\Users\DavidSant\watchers\aaa-fwext.plan.md` (kept in sync for mobile/git_sync access).

**Deferred ideas**: `C:\Users\DavidSant\watchers\TODO.md`.


## What it provides

### Custom tools (LLM-callable)

| Tool | Purpose |
|---|---|
| `wp_open` | Register a watcher on a `.md` file (wraps `effi_watch.cli open`). |
| `wp_process` | Worker only. Block until trigger appears, **consume** it, return the instruction. (Was `wp_wait` in 0.1.0.) |
| `wp_observe` | Orchestrator-safe. Poll a tier file for a new `[reply-start]`/`[reply-end]` block past a baseline byte offset. Does not touch the trigger. |
| `wp_append` | Append a reply via `reply.py` (handles markers + footer). |
| `wp_close` | Disable git_sync for a file. |
| `wp_status_tool` | Raw `effi_watch.cli status`. |
| `wp_send` | **Project-aware**: dispatch a prompt to a tier in the active project. Tier from explicit arg, `!low`/`!med`/`!hi` prefix, or agent judgment (default `med`). Logs routing and concurrency state. |
| `wp_pin` | Append a pinned fact to the active project's `pinned.md`. |
| `wp_share` | Append a note to the active project's shared scratchpad. |

### Slash commands

Single dispatcher: `/wp <subcommand> [args]`.

| Subcommand | Purpose |
|---|---|
| `/wp new <name>` | Scaffold a new project (defaults to `aaa-<name>`). Creates tier files, manifest, shared, pinned; opens all three watchers via `effi_watch.cli`. |
| `/wp list` | List known projects (scans `*.manifest.json` in watchers dir). |
| `/wp switch <base>` | Set the active project for this pi session. |
| `/wp status` | Show active project + tier file state (size, mid-flight). |
| `/wp observe [base] [tier]` | Watch tier file(s) for a new reply (no trigger consumption). Defaults: active project, all tiers. First reply ends the watch. Tab-complete the args. |
| `/wp help` | Show subcommands. |

## Project layout (under `C:\Users\DavidSant\watchers\`)

```
<base>-low.md
<base>-med.md
<base>-hi.md
<base>.shared.md
<base>.pinned.md
<base>.manifest.json
<base>.events.jsonl     ← project-routing log (additive only)
```

## Observability

The extension log at `<base>.events.jsonl` records *only* project-routing
metadata that pi cannot already see in its session JSONL:

- `project_create`, `switch`, `send`, `pin`, `share`, `open`, `error`.
- For `send`: tier, routing source (manual / prefix / agent / tool), concurrency state, 80-char preview, the dispatching pi session file.

Per-message content, model, token usage, latency, and tool traces are *not*
duplicated here — pi's session JSONL is the source of truth for those (verified
via `docs/extensions.md` and the `message_end.usage` event payload).

## Concurrency

`wp_send` checks each tier file for a trailing trigger token (`>>>`) — the
heuristic that an instruction is in-flight. The result is reported in the tool
output and logged. The agent decides whether to escalate to the user. There is
deliberately no mandatory modal at this phase — see plan §Phase 3.

## Active project state

## congo — in-watcher LLM-context control

A long-lived watcher session accumulates context with every instruction→reply cycle. `congo` ("context-go") lets you reshape what the LLM sees on each turn **without** ending the agent loop, forking, or paying for a compaction summariser. State is persisted via `pi.appendEntry` (branch-local) so it survives `/reload`.

Congo maintains a **virtual node tree**: each incoming instruction creates a `CongoNode`. An `anchorNodeId` pointer determines which ancestor path the LLM sees. The on-disk session is never modified.

### Two modes

| Mode | Behaviour |
|---|---|
| **default** (initial) | Anchor advances with each new instruction. The LLM sees the full history — identical to no extension. |
| **freeze** | Anchor is fixed. New instructions become siblings of the anchor's children. Each instruction sees only the path from anchor to root — not the other freeze branches. |

The initial state is **default mode** — i.e. **identical to no extension** until you issue a directive.

### Directives

In both surfaces (pi TUI slash command, or first line of an instruction body in the watched md file):

| Directive | Meaning |
|---|---|
| `/congo` (or `/congo status`) | Report state (mode, anchorNodeId, node count). No change. |
| `/congo list` | Show the virtual instruction tree. In the pi TUI, opens an **interactive overlay picker** (arrow keys to navigate, Enter to set anchor to the selected node, Esc to cancel). In non-TUI modes (RPC, print, in-file directive) prints the textual tree with node IDs, previews, and `[off-path]` / `[ANCHOR]` / `[current]` markers. |
| `/congo N` (N ≥ 1) | Set anchor to node N. Future instructions branch from N. |
| `/congo 0` | Set anchor to ∅ (null). Only the anchor block + current overlay is visible. |
| `/congo -K` (K ≥ 1) | Walk anchor up K steps in the parent chain. |
| `/mode freeze` | Enter freeze mode. Anchor stays wherever it is. |
| `/mode default` | Exit freeze mode. Anchor snaps to the latest node. |
| `/mode` (or `/mode status`) | Report mode. No change. |

### Absolute node numbering — use `/congo list` to inspect

Node IDs are the **1-based position of the opener in the pi session branch** — node 1 is the very first `cli wait found:true` result on the current branch, regardless of branches or mode switches.

If wp is loaded after some instructions have already been sent, those earlier positions appear as orphan root nodes in `/congo list` (parentId=null, no configured relationship to later nodes). They are still visible and navigable via `/congo N`.

Use `/congo list` to see the tree before issuing `/congo N`:

```
[congo] virtual tree (5 node(s), anchor=2, mode=freeze):
  1: "make the tests pass"
  └─ 2: "refactor the auth module" [ANCHOR]
       ├─ 3: "what does testFoo do?" [off-path]
       ├─ 4: "rewrite testBar" [off-path]
       └─ 5: "explain the coverage report" [current]
```

Alternatively, use `/congo -K` to walk up K steps from the current anchor without needing to count absolute IDs.

### Worked examples

**Default mode** — linear, identical to no extension:

```
(1) user: my favourite colour is cyan
    agent: noted
    [in context: anchor + 1]

(2) user: my favourite animal is a hamster
    agent: noted
    [in context: anchor + 1, 2]

(3) user: what's my colour and animal?
    agent: cyan and hamster
    [in context: anchor + 1, 2, 3]
```

**Freeze mode** — enter freeze at node 1, then two instructions:

```
(1) user: my favourite colour is cyan
    agent: noted
    [in context: anchor + 1]

(-) user: /mode freeze  (anchor locked at node 1)

(2) user: my favourite animal is a hamster
    agent: noted
    [in context: anchor + 1, overlay=2]
    i.e. agent sees: cyan + "my favourite animal is a hamster"
    but NOT any prior reply about animals

(3) user: my favourite music is EDM
    agent: noted
    [in context: anchor + 1, overlay=3]  ← sees cyan + "my favourite music is EDM",
    NOT the hamster reply
```

Each freeze branch is independent. The virtual tree looks like:
```
node1 [ANCHOR] ("my favourite colour is cyan")
  ├─ node2 ("my favourite animal...") [off-path]
  └─ node3 ("my favourite music...") [current]
```

**Side-branch navigation** — the capability v2 lacked:

```
(-) user: /congo 2  (navigate anchor back to node 2; still in freeze mode)

(4) user: actually, what's my favourite animal again?
    agent: you said "hamster" (from node 2's branch)
    [in context: anchor + 1, 2, overlay=4]
```

Node 4 branches from node 2. The LLM sees nodes 1, 2, and the current instruction — including the reply about hamsters that was in node 2's branch.

### What's preserved (always)

- Pi's system prompt, AGENTS.md, and any other preamble entries.
- The original "watch X for my instructions" user message.
- The assistant turn that called `cli open` and its result.
- Any silent-loop `cli wait` results that returned `found:false`.

This is the **anchor block**, which ends just before the first `cli wait found:true` result. That first real instruction is node #1 — navigable like any other node, but the anchor block itself is never trimmed.

The **current overlay** (the most recent opener) is also always kept, so the LLM can see whatever it's currently being asked — even if the directive nominally excluded it.

### Defensive sanitation

If an opener (`cli wait found:true` result) ever ends up inside the anchor block, `congo` shallow-copies it and rewrites the JSON to `{found: false, silent_loop: true}` before handing the slice to the LLM. The on-disk session is untouched. This is belt-and-braces against future boundary-detection changes.

### Status bar

| State | Status bar |
|---|---|
| Default mode, anchor at latest (linear) | *(nothing — transparent)* |
| Default mode, anchor navigated off-path | `congo: default (anchor=N)` |
| Freeze mode | `congo: freeze (anchor=N, branches=K)` where K = direct children of anchor |
| Freeze mode, anchor=∅ | `congo: freeze (anchor=∅)` |

### Schema (schemaVersion 3)

```typescript
interface CongoNode {
  id: number;             // 1-based; also = segment index in the message stream
  parentId: number | null; // null = root node
  label?: string;         // future use
}

interface CongoState {
  schemaVersion: 3;
  mode: "default" | "freeze";
  anchorNodeId: number | null;
  nodes: CongoNode[];
}
```

State survives `/reload`. **Clean break: no backwards compatibility.** Any pre-v3 persisted state is discarded on load and the session resumes with a clean default state (non-destructive — the on-disk session is always untouched, so there is no data loss).

### Active project state

Stored via `pi.appendEntry("wp-active-project", { base })`, which persists in
the session file. Survives `/reload`. Per-pi-session — different sessions can
have different active projects.

## What this MVP deliberately does NOT include

- Auto-classifier (no evidence the model needs it).
- Auto-summarisation (pi's built-in `ctx.getContextUsage()` and compaction handle in-session needs).
- Concurrency modal (thin awareness first; modal only on observed failure).
- Inter-watcher messaging (Phase 5 — needs concrete workflow demand).
- Live status panel (Phase 4 — only if you lose track).
- Cost/token tracking (Phase 8 — pi's session files already have the data; build aggregation when needed).

See the plan for the full evidence-triggered roadmap.

## How to run tests

```bash
cd C:/Users/DavidSant/.pi/agent/extensions/wp
node --test --experimental-strip-types __tests__/congo.test.ts __tests__/congo-picker.test.ts
```

(`--experimental-strip-types` is needed because we're feeding TypeScript directly to `node --test` without a build step. Node 22+ accepts it; older Node may need `tsx --test` instead. The `--experimental-strip-types` flag does what jiti does for pi at extension load — strips the type annotations and runs the JS.)

### What's covered

Pure-function unit tests live in `wp/__tests__/`. They use the Node 18+ built-in `node:test` runner with no extra dev-deps. **61 cases total** (52 in `congo.test.ts`, 9 in `congo-picker.test.ts`).

Coverage:
- `parseDirective` — every documented `/congo` and `/mode` syntax + rejection of malformed inputs + negative-coverage assertion that `/mode fork` and `/mode goldfish` are NOT recognised (no backwards compat).
- `applyDirective` — mode switching (`/mode default`, `/mode freeze`), anchor-set (`/congo N`), parent-walk (`/congo -K`), no-op cases.
- `appendOpenerNode` — all five cases: default advances, freeze-on-first, freeze locked, multi-root post-`/congo 0`.
- `buildPathSet` — null anchor (empty set), linear chain, branched tree.
- `getLatestNodeId` — empty and non-empty nodes.
- `parseCliWaitResult` — standard JSON detection + tolerant substring extraction + sentinel rejection.
- `filterContext` — pass-through (reference identity), freeze sibling exclusion, off-path navigation, multi-root, orphan-safety pass, smoke test of anchor-block handling.
- `buildCongoList` — tree display (linear, branched, multi-root), `[off-path]` / `[ANCHOR]` / `[current]` markers, empty-branch case.
- `buildPickerItems` — row construction from state + previews (linear, branched-freeze, multi-root, missing-preview fallback).
- `formatPickerLabel` — marker rendering (anchor / current / off-path / plain).
- `makeSilentLoopJson` — sanity check on the sentinel shape.

The interactive picker's *rendering* (the actual `SelectList` overlay) is deliberately not unit-tested — it follows `docs/tui.md` Pattern 1 verbatim and is exercised by manual smoke test in a real pi session. The pure data-transform layer (`buildPickerItems`, `formatPickerLabel`) is fully covered.

Wiring (`pi.on("tool_result")`, `pi.on("context")`, `/congo` / `/mode` command handlers in `index.ts`) is not unit-tested — exercise it manually via `pi -e ./` or via `/reload` in any wp-loaded session and the in-file `/congo` directive flow. See `wp/PLAN.md` for the testing-layer rationale.

## Manual cleanup (test projects)

```powershell
$base = "aaa-something"
Remove-Item -Force "C:\Users\DavidSant\watchers\$base*"
```
