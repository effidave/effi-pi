# Changelog

All notable changes to the `wp` (Watcher Project) pi extension.

## [0.4.1] — 2026-05-18

### Fixed

- **`/congo list` and TUI picker show correct previews when wp is loaded mid-session.**
  Previously, `node.id` was auto-incremented from 1 within congo's own tracking
  (`nodes.length + 1`), which diverged from the session branch's opener positions
  when the session already had openers before congo became active. Previews were
  then fetched by `getOpenerPreviews` using session-branch positions, causing a
  misalignment: the picker/list showed the wrong instruction text for each node.

### Internal

- `appendOpenerNode(state, openerIndex)` now takes the session-branch opener
  position explicitly (caller computes via `countOpenersInBranch(ctx, id) + 1`).
  `node.id` is now always the opener's 1-based position in the session branch.
- `reconcileWithSession(state, sessionOpenerCount)` — new pure exported function.
  On load, backfills any session opener positions missing from `state.nodes` as
  orphan root nodes (`parentId: null`). If any node has an out-of-range id
  (detected from pre-fix v3 state), discards all nodes and rebuilds from scratch
  (mode preserved, anchor reset to null).
- `loadAndReconcileCongoState(ctx, pi)` — new helper in `index.ts`. Called at
  all four load sites (`session_start`, `tool_result`, `context`, `runDirectiveFromTui`)
  to ensure reconciliation happens consistently before any state is used.
- One-time: any v3 state with node ids outside `1..sessionOpenerCount` is discarded
  and rebuilt on first load post-upgrade. Mode is preserved; anchor is reset to null.

### Tests

67 cases (63 → 67). New: `appendOpenerNode` with explicit `openerIndex` including
non-contiguous mid-session case (+1); `reconcileWithSession` covering no-op,
backfill, out-of-range rebuild, and empty-both cases (+5 → total +6 net of updated
existing tests).


### Breaking — congo v3: tree-native virtual context model

The internal state model for `/congo` and `/mode` has been completely reworked.
State schema bumped to **v3**. **Clean break: no backwards compatibility.** Any
pre-v3 persisted state is discarded on load and the session resumes with a clean
default state (the virtual state is non-destructive and the on-disk session is
always untouched, so there is no data loss).

**What changed:**
- **Internal model**: flat `droppedSegments[]` / `visibleUpTo` replaced by a
  virtual node tree. Each instruction opener (`cli wait found:true`) becomes a
  `CongoNode` with a `parentId`. An `anchorNodeId` pointer determines what the
  LLM sees.
- **`filterContext`**: walks the parent chain from `anchorNodeId` to root and
  includes only segments on that path (plus the current overlay).
- **Mode `"fork"` removed**, replaced by `"default"`. No alias; `/mode fork` is
  no longer recognised.
- **`/mode freeze`** semantics refined: entering freeze never moves the anchor
  forward; exiting (`/mode default`) snaps anchor to the latest node.
- **`/congo N`** now means "set `anchorNodeId` to node N" (vs. old "keep
  segments 1..N"). For sessions that never branched, the effect is identical.
- **`/congo -K`** now walks the parent chain K steps upward (vs. old "drop K
  most recent segments").
- **New capability**: navigate to a side branch with `/congo N` and continue from
  it. Prior branches remain in the virtual tree and are re-accessible at any time.
- **Multi-root support**: when freeze is entered before any instructions arrive,
  the first instruction sets the anchor automatically ("freeze-on-first"). After
  `/congo 0` in freeze mode, subsequent instructions become independent roots.
- **Node creation** (`appendOpenerNode`) extracted as a pure exported function;
  fully unit-tested including all five `appendOpenerNode` cases.
- **Interactive TUI picker for `/congo list`** (`wp/congo-picker.ts`): when run
  from the pi TUI as a slash command, `/congo list` now opens an overlay
  (built with `SelectList` + `DynamicBorder` per `docs/tui.md` Pattern 1) where
  the user arrow-keys through the virtual tree and presses Enter to set the
  anchor to the selected node. In non-TUI surfaces (RPC, print, in-file
  directive) the textual tree is printed as before — the picker is purely
  additive.

**Status bar** (updated format):
- Freeze mode: `congo: freeze (anchor=N, branches=K)`
- Default mode off-path: `congo: default (anchor=N)`
- Default mode linear (transparent): *(nothing shown)*

**Removed (no backwards compatibility):**
- `/mode fork` (use `/mode default`)
- `/mode goldfish` (use `/mode freeze` + `/congo 0`)

**What's unchanged**: `parseDirective` grammar, `parseCliWaitResult`, sentinel
rewrite, orphan-safety pass, defensive anchor sanitation, directive surface (first
line of instruction body or TUI slash command), persistence via `pi.appendEntry`.

### Tests

61 cases, all green (52 in `__tests__/congo.test.ts` + 9 in
`__tests__/congo-picker.test.ts`). Rewritten for v3 state shape. Coverage:
`appendOpenerNode` (5 cases), `buildPathSet` (3 cases), `getLatestNodeId`
(2 cases), tree-based `filterContext` (sibling exclusion, off-path navigation,
multi-root, pass-through reference identity), `buildCongoList` tree display
(linear, branched, multi-root, empty), and `buildPickerItems` / `formatPickerLabel`
for the new picker (9 cases). Negative-coverage test asserts `/mode fork` and
`/mode goldfish` are NOT recognised (no backwards compat).


### Fixed (Issue A) — `/mode` switches no longer reset trim state

0.3.0 made `/mode fork` and `/mode anterograde` wipe `droppedSegments` and `visibleUpTo` to a clean default. That was wrong: the user's mental model is that **mode = behaviour, drops/cap = content management**, and switching the behaviour shouldn't undo the content trim. Worse, the wipe meant any subsequent turn ran in pass-through, leaking the entire on-disk session back into the LLM context (caught in the 15 May Haiku trace where switching from fork+drops to anterograde re-exposed the original "cat" instruction the user had `/congo 0`-dropped earlier).

**New behaviour**: `/mode fork` / `/mode anterograde` only flip the mode bit. Both `droppedSegments` and `visibleUpTo` are preserved across the switch — dormant in the inactive mode, but ready when you switch back. To wipe trim state explicitly, issue `/congo 0` (or specific `/congo M` / `/congo -K`) after the mode switch.

Legacy aliases (`/mode default`, `/mode goldfish`) follow the same preservation rule — `default` just flips to fork; `goldfish` flips to anterograde **and** sets `visibleUpTo: 0` (because the goldfish behaviour explicitly requires the cap=0).

### Added (Issue B) — `/congo list`

New directive that returns a numbered list of every opener instruction on the current branch, with each instruction text truncated to 60 chars and a `[dropped]` marker for any segment that's currently invisible per the active state. Lets users see what each absolute segment number maps to before issuing a `/congo M`. Available both as an in-file directive and as `/congo list` in the pi TUI; sentinel-rendered to the agent so no spurious reply.

```
[congo] list (4 segment(s)):
  1: "We're going to play list game. First animal: cat"
  2: "fish"
  3: "badger" [dropped]
  4: "ant"
```

### Tests

38 cases, all green. Added regression for Issue A (state preserved across mode switches) and coverage for `buildCongoList` (numbered enumeration, `[dropped]` marking, empty-branch case).

### Migration notes

- Anyone whose state was reset by 0.3.0/0.3.1 mode switches should re-issue `/congo M` after this lands to restore the desired trim. Persisted v2 state from earlier 0.3.x is loaded as-is (no schema change).
- The legacy aliases `/mode default` and `/mode goldfish` continue to parse with deprecation acks. The deprecation window remains one release.

## [0.3.1] — 2026-05-15

### Fixed — congo: directive sentinel was provoking the agent to reply

- **Sentinel JSON shape changed** from `{found: true, instruction: "[congo] ..."}` to `{found: false, silent_loop: true, _meta: {intercepted_by: "congo", ack: "..."}}`. Previously, when a `/congo` or `/mode` directive was intercepted, the rewritten toolResult looked like a normal user instruction ("[congo] fork: kept segments 1..1; ..."), and the agent dutifully called `wp_append` to acknowledge it — polluting the watched md file with phantom replies. Now the rewrite mimics a silent-loop poll, so the agent immediately calls `cli wait` again with no spurious reply.
- **Knock-on simplification**: the directive's own segment is no longer a counted opener (it's now a `found:false` result), so it doesn't need to be added to `droppedSegments`. `applyDirective` is cleaner. State after `/congo M` in fork mode = `dropped {M+1, ..., currentMaxIdx}` (was previously `{M+1, ..., currentMaxIdx + 1}` to also drop the directive's-own).
- **Ack wording**: "kept segments 1..0" replaced with "kept no past segments" when M=0. Same fix for the anterograde `visibleUpTo=0` case.

### Triggered by
15 May 2026 Haiku 4.5 watcher session post-trace (`2026-05-15T12-42-24-481Z_*.jsonl` lines 3-4): user wrote `/congo 1` in the watched file, congo correctly intercepted and updated state, but Haiku saw the rewritten toolResult and replied "Got it — continuing to watch for the next animal" via `wp_append`, writing that to the watched file. The state mutation was correct; the side effect of an unwanted assistant reply was the bug.

### Tests
`__tests__/congo.test.ts` updated to match the simplified `applyDirective` semantics: directive's-own segment removed from all droppedSegments expectations. New explicit test `makeSentinelJson is a silent_loop shape (so the agent does not reply to a directive)`. 35 cases, all green.

## [0.3.0] — 2026-05-15

### Changed (BREAKING) — congo: two-mode redesign with fork as the new default
- **Mode names changed**: `default` → **`fork`** (now the initial mode), `goldfish` → **`anterograde`** (with `/congo 0` for goldfish-equivalent behaviour). The mode rename is the lever that distinguishes "new context accumulates after a directive" (fork) from "new context is processed but not retained" (anterograde).
- **`/congo M` semantics changed**: now means **"keep segments 1..M"** (inclusive), not "before instruction M". So `/congo 3` keeps segments 1, 2, AND 3 — not 1 and 2 as before. `/congo 1` keeps segment 1; `/congo 0` keeps no past segments. The new semantic is consistent across both modes.
- **`/congo -K` semantics**: in fork mode, drops the K most recent non-dropped segments (skipping already-dropped ones). In anterograde mode, lowers `visibleUpTo` by K (clamped at 0). Same as before for anterograde.
- **State schema bumped to v2**: `{ schemaVersion: 2, mode: "fork" | "anterograde", droppedSegments: number[], visibleUpTo: number | null }`. Old v1 state is **automatically migrated** on load by `loadCongoState`:
  - v1 `mode: "default", visibleUpTo: null` → v2 `mode: "fork", droppedSegments: [], visibleUpTo: null`
  - v1 `mode: "default", visibleUpTo: K` → v2 `mode: "anterograde", droppedSegments: [], visibleUpTo: K`
  - v1 `mode: "goldfish"` → v2 `mode: "anterograde", droppedSegments: [], visibleUpTo: 0`
- **Legacy `/mode default` and `/mode goldfish` still parse**, with a deprecation note in the ack and a one-release window before removal. They map to `/mode fork` and `/mode anterograde + /congo 0` respectively.

### Why
The previous design always dropped new segments (effectively goldfish-from-N). Per the user's design intent, the more useful default is **"reset to a snapshot of the past, then accumulate new context normally"** — i.e. forking. Anterograde mode is preserved for the original "freeze the past, see only the current turn" workflow. Goldfish mode disappears as a named mode because it's just `anterograde + /congo 0`.

### Tests updated
`__tests__/congo.test.ts` rewritten for the new state machine: 34 cases, all green. Includes the user's worked examples (fork mode after `/congo 1` with subsequent turns; anterograde mode with frozen `visibleUpTo=1`) as explicit fixtures.

### Migration / impact for existing users
- Persisted state from 0.2.x is migrated transparently on first `/reload`.
- Users who relied on `/mode goldfish` should switch to `/mode anterograde` and (optionally) `/congo 0`. Old syntax still works for one release.
- Users who relied on `/congo M` meaning "before M" should mentally adjust to "keep up to M" — most cases work the same way (`/congo 0` still drops everything; `/congo currentMaxIdx` still keeps everything; the only change is the off-by-one for intermediate values, e.g. `/congo 3` after 5 turns now keeps {1,2,3} where it previously kept {1,2}).

## [0.2.4] — 2026-05-15

### Added — Layer 2 unit tests for congo (`__tests__/congo.test.ts`)
- 30 test cases across `parseDirective`, `applyDirective`, `parseCliWaitResult`, `filterContext`, `makeSilentLoopJson`. Uses Node 18+ built-in `node:test` runner; **no test-framework dev-dep**, no `package.json` change.
- Run: `node --test --experimental-strip-types __tests__/congo.test.ts` from the `wp/` dir.
- Includes explicit regression tests for the bugs fixed in 0.2.3:
  - `applyDirective: /mode default clears stale visibleUpTo even when already in default` (covers UX bug 3).
  - `filterContext: regression — every kept opener has its matching assistant in the slice (the bug we shipped)` (covers structural bugs 1 + 2 — the `tool_use` vs `toolCall` part-type mismatch and the segment-extension fix).
- Tests use synthetic AgentMessage fixtures with pi's internal `type: "toolCall"` shape, so they exercise the same code paths the runtime does.
- README.md "Tests" section added documenting how to run + coverage scope. PLAN.md notes that wiring (event handlers, command handlers in `index.ts`) is not unit-tested — exercised manually via `pi -e` / `/reload`.

### Triggered by
The 0.2.3 fixes restored congo to working order, but the underlying bug class (silently shipping a context-filter regression) had no test coverage to prevent recurrence. This adds the lightest viable Layer 2 (unit-test) discipline per the testing-layers analysis (see `ext-check-hi.md` discussion thread, 15 May 2026). Layers 3 (integration smoke) and 4 (SDK-based programmatic) remain deferred until evidence justifies their cost.

## [0.2.3] — 2026-05-15

### Fixed — congo: critical context-filter bugs causing tool-result blindness
- **Pairing-safety check looked for the wrong content-part type.** `congo.ts` `filterContext` step 5 checked for `part.type === "tool_use"` (Anthropic wire format) but pi's internal AgentMessage uses `type: "toolCall"`. Result: the pairing-safety pass found ZERO tool_use ids on every assistant message and **dropped every kept toolResult as an orphan**. Whenever congo was active (mode goldfish OR visibleUpTo non-null), the LLM saw assistant tool calls but no results — manifesting as Haiku reporting "the command didn't return a result" / "the file doesn't exist" / "the wp_open is also returning no result" on perfectly successful tool calls (see `ext-check-low.md` 15 May 2026 trace). Fix: accept both `"toolCall"` and `"tool_use"` spellings.
- **Segments didn't include the assistant message that initiated them.** Each kept opener (a `cli wait` toolResult) needs its matching assistant tool_use call to come immediately before it (LLM API requirement). The previous slicing started each segment at the opener itself, so even with the pairing fix the current opener would be orphaned (its assistant tool-call lived in the previous, dropped, segment). Fix: introduced `segStart(i)` helper that walks back one message to include the preceding assistant message; anchor's right edge correspondingly moved back by one.
- **`/mode default` was a no-op when already in default mode**, leaving any stale `visibleUpTo: 0` cap in place forever. Users who hit the bug above had no clean way to clear `visibleUpTo` back to `null` ("unlimited") short of running `/mode goldfish` then `/mode default`. Fix: `/mode <m>` now unconditionally normalises `visibleUpTo` for the target mode (null for default, 0 for goldfish), even when mode is already correct.

### Triggered by
15 May 2026 Haiku 4.5 / GitHub Copilot watcher session that became the smoking gun for diagnosing this. The user used `/congo` in a watched md file (presumed `/congo 0`); from that point on, the watcher session lost all tool-result visibility. After several restart attempts, `/congo status` revealed `mode=default visibleUpTo=0 currentMaxIdx=8` — a state shape the user had no way to clear without already knowing the goldfish-roundtrip workaround.

### Migration / impact
Users with a watcher session whose state shows `visibleUpTo=0` in `default` mode should run `/mode default` (now idempotent and curative) to restore unlimited context. Or run `/mode goldfish` then `/mode default` if they're on a pre-0.2.3 build that still has the no-op bug.

## [0.2.2] — 2026-05-15

### Changed — Graded Autonomy Labelling on every wp tool guideline
- **All `promptGuidelines` bullets across `wp_open`, `wp_process`, `wp_append`, `wp_observe`, `wp_send`, `wp_pin`, `wp_share` now carry an explicit MHP position label** per the labelling framework added to the Minimal Harness Principles (`improving-pi/minimal-harness-principles.md` PART A §7, "Graded Autonomy Labelling").
  - **`FYI:`** — supplying information the agent did not previously have. Used for the Windows-bash backslash awareness on `wp_open` / `wp_process` / `wp_append`.
  - **`Good practice:`** — encouraging good practice via positive language. Used for tier-routing guidance, wp_pin/wp_share usage patterns, the wp_send concurrency-aware heuristic, and the orchestrator-uses-wp_observe-after-wp_send pattern.
  - **`Rules:`** — mandatory; reserved for failure-mode prevention where encouragement was insufficient. Used for the trigger-stealing prohibition (wp_process / wp_observe) and the !v verbatim contract (wp_send).
- Phrasings reworded to match the chosen label (e.g. "Use X to do Y" → "Good practice: A successful agent uses X to do Y"; "Do not call X" preserved as "Rules: DO NOT call X" to signal the (d) rung).
- **No new bullets added in this revision** — only relabelling and rephrasing existing ones for self-evident MHP positioning.

### Why
Makes the wp guidelines self-auditing. Future maintainers (human or agent) can see at a glance which bullets are at the encouraging rung vs the mandatory rung, and whether escalation is justified. Also makes the guidelines act as a worked example of the labelling framework for other extensions to follow.

## [0.2.1] — 2026-05-15

### Added — awareness guideline (Draft C, GAFA(ii) trial)
- **`promptGuidelines` bullet on `wp_open`, `wp_process`, `wp_append`** — surfaces the Windows bash backslash-stripping quirk and notes that the wp tools accept `filepath` as a tool argument (no shell parsing). Same single line on each tool, named per the docs' "each guideline must name the tool" rule.
  - Bullet text: "On Windows, bash strips backslashes from unquoted paths; wp_<tool> accepts filepath as a tool argument and bypasses shell parsing entirely."
- **MHP position**: encouraging (GAFA(ii) / GAFI(a)(ii)). Positive-framed, declarative, no prohibitions or imperatives. Trying Draft C first — the lightest of three drafts (see `ext-check-hi.md` discussion thread, 15 May 2026) — to test whether informational awareness alone moves the needle for small-model cohorts.
- **Triggered by**: 15 May 2026 Haiku 4.5 session in `ext-check-low.md` ran `ls -la C:\Users\DavidSant\watchers\` unquoted, hit bash backslash stripping, concluded the directory didn't exist, asked the user to create files that already existed. The agent saw the bash error but did not self-correct; GAFA(i) (let the model see the evidence) demonstrably wasn't enough.
- **Exit ramp**: remove if the next 4 weeks of wp event logs and ad-hoc observation show no recurrence of "agent ran bash to verify a path before calling wp_*" pattern. Escalate to Draft B (or to Option 2 — bash spawn-hook auto-quote) only if Draft C proves insufficient.

## [0.2.0] — 2026-05-15

### Added — `congo` (context-go): in-watcher LLM-context control
- **`congo.ts` module** — pure parser, state machine, and `context`-event filter for slicing what the LLM sees on each turn of a long-lived watcher session.
- **`/congo` and `/mode` slash commands** in the pi TUI; same syntax also accepted as the body of an instruction in the watched markdown file (intercepted in a `tool_result` handler).
- **Two modes**:
  - `default` — unchanged behaviour unless `/congo N` or `/congo -K` is used to set a cap. `visibleUpTo` is sticky once set.
  - `goldfish` — locks `visibleUpTo` at 0; each LLM call sees only the anchor (preamble + watcher-open block) plus the current instruction's segment.
- **Directives**:
  - `/congo M` — reset to before instruction M (`visibleUpTo := max(0, M−1)`).
  - `/congo -K` — undo last K instructions (`visibleUpTo := max(0, currentMaxIdx − K)`).
  - `/congo` / `/congo status` — report state.
  - `/mode default` / `/mode goldfish` / `/mode status` — mode control.
- **Persisted via `pi.appendEntry("wp-congo-state", ...)`** — survives `/reload`, branch-local (uses `getBranch`).
- **Pairing safety**: orphan tool results are dropped before the slice is returned to pi, preventing provider-side 400s on tool-call/result mismatches.
- **Defensive anchor sanitation**: any `cli wait` `found:true` result that ends up in the anchor block (shouldn't, but cheap to enforce) is rewritten to a `silent_loop` placeholder before reaching the LLM.
- **Status bar integration**: when `mode ≠ default` or `visibleUpTo ≠ null`, a `congo: <mode> (cap=N)` entry appears in the wp status row.

### Triggered by
- File-watcher sessions accumulating unbounded context across many instruction→reply cycles. Goldfish mode is the cheap, reversible workaround that doesn't require process restart, fork, or paid summariser compaction.

## [0.1.2] — 2026-05-14

### Added
- **`/wp observe [base] [tier]` slash command** — user-facing equivalent of `wp_observe`. Polls tier file(s) of a project for a new `[reply-start]`/`[reply-end]` block past a per-file baseline (no trigger consumption). Defaults: active project, all three tiers. First new reply ends the watch and is printed via `ctx.ui.notify`. Tab-completes both arg positions: tier shorthand or project base for arg 1, tier for arg 2.
- Internal `findNewReply(text, baselineBytes)` helper, now shared by `wp_observe` (tool) and `/wp observe` (slash command).

## [0.1.1] — 2026-05-14

Fixes the orchestrator-steals-trigger foot-gun and clarifies the multi-session worker setup.

### Changed (BREAKING for callers of `wp_wait`)
- **Renamed `wp_wait` → `wp_process`.** The verb now reflects the destructive action (consumes the `>>>` trigger by rewriting it to `<<< [processed ...]`). Description and `promptGuidelines` warn that this is for **worker sessions only** — the orchestrator must never call it on a tier file it dispatched to.

### Added
- **`wp_observe`** tool — non-destructive monitor. Polls a watched tier file for a new `[reply-start]` … `[reply-end]` block appearing past a baseline byte offset (default = file size at call time). Accepts `tier` shorthand when an active project is set. This is what the orchestrator should call after `wp_send` if the user asks to watch for a worker reply.
- **`/wp new` post-creation message** now spells out that tier files are not auto-staffed; lists the exact `watch <filepath> for my instructions` prompt to run in each new pi session, and points to `wp_observe` (not `wp_process`) for monitoring.

### Fixed
- **Trigger-stealing bug** observed in op3: orchestrator session called `wp_wait` after `wp_send`, which consumed the trigger before the worker session could see it. Worker therefore never woke; user saw `<<< [processed ...]` markers with no replies. Root cause: `wp_wait` wrapped `effi_watch.cli wait` in non-metadata-only mode, which atomically rewrites the trigger as a side effect of detection. Mitigated by the rename (signals destructive intent) + `wp_observe` (provides a safe alternative) + tightened `promptGuidelines` on both tools.

## [0.1.0] — 2026-05-14

Phase 0 + Phase 1 MVP. See [`PLAN.md`](./PLAN.md) for the full roadmap.

### Added
- **Phase 0 — thin tool wrappers** around `effi_watch.cli`: `wp_open`, `wp_wait`, `wp_append`, `wp_close`, `wp_status_tool`. All use `pi.exec` with `ctx.signal` propagation and `truncateHead` for output truncation.
- **Phase 1 — projects as first-class objects**: `/wp` slash command with subcommands `new`, `list`, `switch`, `status`, `help`. Active project persisted via `pi.appendEntry` (branch-local).
- **Phase 1 — routing tools**: `wp_send` (tier resolved from explicit arg / `!low`/`!med`/`!hi` prefix / agent default), `wp_pin`, `wp_share`. All have `promptSnippet` + `promptGuidelines` for system-prompt visibility.
- **Phase 1 — observability core**: per-project `<base>.events.jsonl` recording project-routing metadata only (additive — no duplication of pi's session JSONL data).
- **Concurrency awareness (thin)**: `wp_send` reports a per-tier `mid-flight` heuristic; agent decides whether to escalate.

### Design notes
- Built against the [Minimal Harness Principles](`C:\Users\DavidSant\.pi\agent\skills\improving-pi\minimal-harness-principles.md`). Phases 2+ are evidence-triggered, not pre-built.
- Cross-process file collision deferred to Phase 3, design pre-recorded in `PLAN.md` (project-level claim file as the recommended starting point).
