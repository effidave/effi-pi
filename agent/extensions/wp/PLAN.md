# File-Watcher Pi Extension — Phased Plan (rev 2)

> Design notes captured from the `aaa-fwext` watcher session, 14 May 2026.
> Source conversation: `aaa-fwext.md` (and daily logs under `_data/aaa-fwext.md.logs/`).
> Rev 2 incorporates the Sonnet review against the Minimal Harness Principles
> (`C:\Users\DavidSant\.pi\agent\skills\improving-pi\minimal-harness-principles.md`).
>
> **Canonical home**: this file lives alongside the extension at
> `C:\Users\DavidSant\.pi\agent\extensions\wp\PLAN.md`. Future maintainers
> (human or agent) should read it there before changing the extension. A
> mirror is kept at `C:\Users\DavidSant\watchers\aaa-fwext.plan.md` for
> mobile/git_sync access — keep the two in sync when editing.

## Goal

Turn the existing `file-watching` skill + `effi_watch` CLI into a first-class **pi extension** that provides:

- Watcher *projects* (multiple tier files + shared context as one unit).
- A substrate for inter-watcher messaging — enabling spec review, outcome loops, and other multi-agent workflows.
- The smallest possible scaffolding to let real failures surface so subsequent phases can be evidence-driven.

An extension (vs. the current skill) gets first-class access to: custom tools, lifecycle hooks, the TUI (panels/modals/status bar), background processes, slash commands, and the SDK (so it can make its own LLM calls without burning agent turns).

## Principles

This plan is governed by the **Minimal Harness Principles**:
- **ACP**: agents need awareness of, and capability to address, problems.
- **AP2–4**: prefer letting the model work; only build harness for problems the model can't solve itself; stay as close to *thin* as possible (thin → encouraging → controlling).
- **GAFA/GAFI**: when adding awareness or remediation, escalate gradually based on observed evidence, not speculation.
- **FUP9**: build observability *first* so subsequent decisions are evidence-driven.

Every phase below carries a GAFA/GAFI annotation declaring:
- **Triggered by**: what observed failure does this address?
- **Position**: thin / encouraging / controlling.
- **Exit ramp**: what would let us downgrade or remove this in future?

A phase with `Triggered by: speculation only` should not be built until evidence accumulates.

## Phase 0 — Extension skeleton (½ day) — **MVP**
Stand up the scaffolding so we have something to iterate on.
- Pi extension manifest + entry point.
- Wraps the existing `effi_watch.cli` as custom tools (`wp_open`, `wp_wait`, `wp_append`, `wp_close`, `wp_status`) so the agent stops needing the skill markdown to know how to call them.
- One slash command `/wp status` that mirrors `cli status`.
- **Exit criteria**: skill becomes optional; existing watchers keep working.
- **GAFA/GAFI annotation**:
  - **Triggered by**: skill markdown is read into context for every session that uses watchers — wasteful, easy to drift.
  - **Position**: thin (ACP/awareness; pure capability surfacing).
  - **Exit ramp**: n/a — pure capability improvement.

## Phase 1 — Project as a first-class object + observability core (1–2 days) — **MVP**

Two things bundled because they share the same data substrate:

### 1a. Projects
- `/wp new <name>` scaffolds a project: tier files (`<base>-low.md`, `-med.md`, `-hi.md`), `<base>.shared.md`, `<base>.pinned.md`, `<base>.manifest.json`, `<base>.events.jsonl`, opens all three watchers via `effi_watch.cli`.
- `/wp list` scans the watchers dir for `*.manifest.json` and lists projects.
- `/wp switch <name>` sets the active project for the current pi session (stored via `pi.appendEntry`).
- `/wp status` shows the active project plus current state of each tier file.
- `manifest.json` holds: prefix, tier filenames, default models per tier (informational), notes.

### 1b. Observability core
> Built into Phase 1 because everything downstream depends on it (FUP9). Designed to be **additive only** — nothing already tracked by pi is duplicated.

**What pi already tracks** (verified against `docs/extensions.md` and `docs/session-format.md`):
- Per-message timestamps, content, role, model, token usage, cost — all in session JSONL.
- Tool call inputs, outputs, durations.
- Live context usage via `ctx.getContextUsage()`.
- Compaction (auto-summarisation) is built-in.

**What the extension log adds** (project-routing metadata pi cannot know):
- Per-project JSONL at `<base>.events.jsonl`. Each entry: `{ ts, kind, tier?, routing?, concurrency_state?, preview?, project, session_file? }`.
- Event kinds (initially): `project_create`, `switch`, `send` (prompt dispatched to a tier), `pin`, `share`, `error`.
- `routing` records whether the agent or the user chose the tier, and on what basis (manual / prefix override / agent judgment / tool override).
- `concurrency_state` records what the extension knew about other watchers at dispatch time (idle / mid-flight: <details>).

The log is intentionally lightweight. The session JSONL files (one per pi session, one per tier) remain the source of truth for content, model, tokens, and tool traces; the project log just lets a future analyser stitch project-level decisions together across sessions.

- **GAFA/GAFI annotation**:
  - 1a: **Triggered by**: current implicit-project pattern is hard to enumerate, switch between, and reason about. **Position**: thin (awareness/capability — gives projects a name and a manifest, doesn't constrain agent behaviour). **Exit ramp**: n/a.
  - 1b: **Triggered by**: anticipated need (FUP9 makes this preemptive observability legitimate). **Position**: thin (logging only, no enforcement). **Exit ramp**: drop the log if it's not used by any analysis tool after 6 months.

## Phases 2–7 — evidence-triggered, not pre-built

### Phase 1.5 — congo (context-go) [shipped 0.2.0, 2026-05-15]
- **Triggered by**: long-lived watcher sessions (file-watching skill) accumulating unbounded LLM-context across many instruction→reply cycles. Auto-compaction would either fire too late or burn paid LLM calls on the summariser; `/new` / `ctx.newSession` would kill the agent loop the watcher depends on.
- **Position**: thin (opt-in by directive; `default` mode is a pass-through; `goldfish` mode is the explicit goldfish workflow). Lives in the `context` event — non-destructive: the on-disk session is unchanged, only what the LLM sees is sliced.
- **Surfaces**: in-file directives (`/congo`, `/mode`) intercepted via `tool_result` on bash/wp_process, plus pi TUI slash commands `/congo` and `/mode` registered by the wp extension.
- **Exit ramp**: if pi ships a built-in equivalent (e.g., a per-session sliding-window primitive), deprecate `/congo` to a thin shim and remove `congo.ts` after one release cycle.

### Phase 1.6 — wp tool guideline: Windows bash awareness (Draft C) [shipped 0.2.1, 2026-05-15]
- **Triggered by**: 15 May 2026 Haiku 4.5 session ran `ls -la C:\Users\DavidSant\watchers\` unquoted, hit bash backslash stripping, concluded the directory didn't exist. Saw the failure but did not self-correct — GAFA(i) (raw evidence access) was insufficient for the small-model cohort.
- **Position**: encouraging (GAFA(ii) / GAFI(a)(ii)). Single declarative bullet on `promptGuidelines` of `wp_open`, `wp_process`, `wp_append`. Positive-framed, no imperatives or prohibitions. Draft C of three drafts (see audit thread); chosen as the lightest viable intervention.
- **Exit ramp**: remove if 4 weeks of wp event logs show no recurrence of "agent ran bash to verify a path before calling wp_*" pattern. Escalate to Draft B (more verbose) or Option 2 (bash spawn-hook auto-quote) only on observed insufficiency.

### Phase 1.7 — congo Layer 2 unit tests [shipped 0.2.4, 2026-05-15]
- **Triggered by**: 0.2.0 congo shipped with three latent bugs (`tool_use` vs `toolCall` part-type mismatch, missing segment-extension to include the assistant tool-call before each opener, no-op `/mode default` when already in default mode) that strip-mined every toolResult from the LLM-facing context whenever congo was active. Caught only when the user surfaced the in-flight `visibleUpTo=0` state via `/congo status` and traced an unrelated-looking "Haiku is hallucinating tool results" symptom back to congo. Discipline gap: the `congo.ts` module was designed pure-and-testable but shipped without tests.
- **Position**: maintainer-side discipline (Layer 2 of four testing layers; see `ext-check-hi.md` audit thread, 15 May 2026, for the testing-layer analysis). Layers 1 (manual smoke), 3 (integration smoke), and 4 (SDK-based programmatic) remain deferred per evidence-driven escalation.
- **Surfaces**: `wp/__tests__/congo.test.ts` (30 cases, `node --test --experimental-strip-types __tests__/congo.test.ts`). README.md "Tests" section documents the runner and coverage.
- **Scope**: pure-function exports of `congo.ts` only — `parseDirective`, `applyDirective`, `parseCliWaitResult`, `filterContext`, `makeSilentLoopJson`. Wiring (`pi.on` handlers, command registrations in `index.ts`) remains exercised manually via `/reload` + dogfooding.
- **Exit ramp**: tests stay forever; cost is one ~17 KB file and ~300 ms runtime. Layer 3 / Layer 4 escalation is justified only if a future regression escapes Layer 2.
- **Maintainer trap**: the `__tests__/congo.test.ts` fixtures encode pi's internal `AgentMessage` shape (`type: "toolCall"` on assistant content parts; `toolCallId` on toolResults). If pi ever changes that shape, the fixtures and `assertNoOrphans` helper must be regenerated to match — stale fixtures pass tests against a shape pi no longer uses, producing false confidence.

### Phase 1.8 — congo two-mode redesign (fork + anterograde) [shipped 0.3.0, 2026-05-15]
- **Triggered by**: 15 May 2026 user request. The original "goldfish-from-N" semantics (default + visibleUpTo=K dropped new segments forever) was less useful in practice than "reset to a snapshot, then accumulate from there" — the natural session-fork operation. Goldfish behaviour was retained as `anterograde + /congo 0`.
- **Position**: thin (additive feature, opt-in by directive; the new initial state is a strict no-op pass-through). The change is a re-architecture of an existing thin feature, not an escalation up the MHP scale.
- **Surfaces**: same as Phase 1.5 (in-file directives + `/congo` `/mode` slash commands), but with renamed mode names (`fork` / `anterograde`) and revised `/congo M` semantics ("keep up to M" not "before M").
- **Migration**: schemaVersion bumped to 2; v1 state auto-migrates on `loadCongoState`. Legacy `/mode default` and `/mode goldfish` accepted as one-release deprecation aliases.
- **Tests**: `__tests__/congo.test.ts` rewritten (34 cases, all green) with the user's two worked examples included as fixtures.
- **Exit ramp**: same as Phase 1.5 — if pi ships a built-in equivalent (per-session sliding-window primitive with branch awareness), deprecate `/congo` to a thin shim and remove `congo.ts`. The legacy alias warning prepares for one further name-cleanup release after that.

### Phase 1.9 — congo: `/mode` preserves state + `/congo list` [shipped 0.3.2, 2026-05-15]
- **Triggered by**: 15 May 2026 user trace with `/mode anterograde` after a sequence of `/congo M` directives. The 0.3.0 design wiped `droppedSegments`/`visibleUpTo` on every `/mode` switch, leaking the entire on-disk session into the next LLM call (the user observed Haiku narrating about "cat" from a long-dropped instruction). Separate observation: `/congo M` uses absolute opener indices, which is opaque after a long session with sub-conversations.
- **Position**: encouraging (GAFA(ii)) for the inspection tool (`/congo list` makes absolute numbering legible to the user); thin (correction of a mis-design) for the `/mode` preservation fix.
- **Surfaces**: same in-file directives + TUI commands. New directive `/congo list`. Same sentinel rendering for both new behaviours.
- **Exit ramp**: tests stay; behaviours stay until / unless a future redesign decides absolute numbering is worth replacing with relative-to-most-recent-`/mode` semantics (Option 3 from the audit thread; not currently justified).




Build only when the Phase 1 event log shows the listed failure mode. Each phase should start at the lightest level on the thin → encouraging → controlling scale.

### Phase 1.10 — congo v3: tree-native virtual context model [shipped 0.4.0, 2026-05-18]
- **Triggered by**: 18 May 2026 user request. The flat drop-list model (`droppedSegments[]` / `visibleUpTo`) was recognised as a limited linearisation of what should be a tree. The user wanted `/tree`-like navigation over the virtual instruction history — the ability to revisit a prior sub-conversation branch and continue from it — rather than just dropping segments from a linear list.
- **Position**: thin (same opt-in by directive; `default` mode is a strict pass-through; `freeze` mode adds anchor-based branching; on-disk session untouched).
- **Surfaces**: same in-file directives + `/congo` `/mode` slash commands. `/congo list` in the pi TUI now opens an **interactive overlay picker** (`wp/congo-picker.ts`, built with `SelectList` + `DynamicBorder` per `docs/tui.md` Pattern 1) for arrow-key navigation; non-TUI surfaces fall back to the textual tree. `appendOpenerNode` extracted as a pure exported function so node-creation logic is unit-testable.
- **Migration**: schemaVersion bumped to 3; **clean break, no backwards compatibility**. Pre-v3 state discarded on load; `/mode fork` and `/mode goldfish` are no longer recognised (negative-coverage test guards against re-adding them).
- **Tests**: rewritten and extended — **61 cases total, all green** (`__tests__/congo.test.ts`: 52; `__tests__/congo-picker.test.ts`: 9). Coverage: `appendOpenerNode` (5 cases), `buildPathSet`, `getLatestNodeId`, tree-based `filterContext` (sibling exclusion, off-path navigation, multi-root, pass-through reference identity), `buildCongoList` tree display, `buildPickerItems` + `formatPickerLabel` for the picker.
- **Exit ramp**: same as Phase 1.5 — if pi ships a built-in equivalent, deprecate `/congo` to a thin shim.

### Phase 1.10 follow-up — congo v3: node.id alignment fix [shipped 0.4.1, 2026-05-18]
- **Triggered by**: code review during 0.4.0 development. `appendOpenerNode` used `nodes.length+1` as node.id, which diverges from `getOpenerPreviews`'s 1-based session-branch position when wp is loaded mid-session. User-visible: `/congo list` and TUI picker show wrong previews.
- **Fix**: `appendOpenerNode` takes explicit `openerIndex` (session-branch position, computed by caller). `reconcileWithSession` backfills missing positions as orphan roots and detects/rebuilds stale state. All four `loadCongoState` call sites in `index.ts` now go through `loadAndReconcileCongoState`.
- **Tests**: 67 cases, all green.

### Phase 2 — Routing assistance
- **Triggered by**: event log shows agent consistently routing tasks to the wrong tier (>20% reclassified manually).
- **Phase 2 thin**: `wp_classify(prompt)` — *available* tool that returns suggested tier + rationale, but doesn't auto-route. Logs each invocation.
- **Phase 2 encouraging**: add a one-line nudge to the system prompt when in a wp project: "Consider whether the task tier matches the prompt's complexity."
- **Phase 2 controlling** (only if the above don't work): mandatory classifier in the `wp_send` path.
- **Exit ramp**: remove if reclassification rate stays below threshold for 4 weeks.

### Phase 3 — Concurrency awareness
- **Triggered by**: any incident of destructive concurrent dispatch (lost work, conflicting writes, double-billed runs). The canonical incident shape is **cross-process file collision**: two tier sessions (e.g. `med` and `hi`) editing the same source file in separate pi processes.
- **Phase 3 thin**: `wp_send` already returns a tier-level `mid-flight: { tier, started, preview }` field. Agent decides whether to proceed, queue, or escalate to user (this is ACP, not AP — the user's request to be consulted is handled by the agent's judgment of when to ask).
- **Phase 3 encouraging**: prompt nudge — "Before dispatching, check if a watcher in this project is mid-flight; consult the user if the task could conflict."
- **Phase 3 controlling**: TUI modal forces the user to choose Concurrent / Queue / Replace / Abort.
- **Single-session model**: stick with N separate pi sessions per tier (current pattern). Do not collapse to a single session — coordination complexity outweighs the benefit until proven otherwise.
- **Exit ramp**: stay at the lowest level that prevents incidents.

#### Why `withFileMutationQueue` is NOT the answer for cross-process collision

`withFileMutationQueue` (from `@earendil-works/pi-coding-agent`) is **in-process state**. It coordinates parallel tool calls *within a single pi session* (e.g. a custom tool and built-in `edit` both writing the same file in one assistant turn). Each pi session has its own queue — it does nothing across two tier sessions editing the same source file.

#### Cross-process file collision — design (build on first incident)

When the first incident occurs, implement option 2 below. Options 1 and 3 are escalation paths if option 2 proves insufficient.

1. **OS-level file lock** (Windows: `LockFileEx`; POSIX: `flock`). Each tier acquires an advisory lock before editing. Cleanest semantically but invasive — wraps every `write`/`edit` and creates new failure modes (lock leaks if a session crashes).

2. **Project-level claim file** (recommended starting point, MHP-aligned). Each tier session announces "I am touching `<paths>`" at the start of work and "done" at the end, by appending to `<base>.claims.jsonl`. `wp_send` reads recent unresolved claims and includes them in the dispatch result so the agent can defer or escalate. Encouraging, not controlling: the agent reads the claims file and decides; the harness does not enforce.

   ```
   {"ts":"...","tier":"med","action":"claim","paths":["src/auth.ts"],"session":"<pi session file>"}
   {"ts":"...","tier":"med","action":"release","paths":["src/auth.ts"]}
   ```

   Implementation surface: a tiny pre-edit hook in each tier session (via the wp extension's `tool_call` handler) that appends a claim before built-in `edit`/`write`/`bash` touches a path; `tool_result` releases it. Or, simpler first cut: have wp_send accept an optional `expected_paths` arg so the agent can declare intent at dispatch time without per-tool-call hooking.

3. **Phase 5 inter-watcher messaging applied to file claims**. Roles declare paths in `manifest.json`; collisions are surfaced through the messaging substrate. Same idea as #2 but lives in the wider Phase 5 system.

**Most multi-tier work is complementary** (low writes tests, hi writes architecture docs, med refactors a service) so collisions may be rare in practice. This design is recorded so the response to the first real incident is fast, not so it gets pre-built.

### Phase 4 — Live status panel
- **Triggered by**: user reports losing track of what watchers are doing.
- TUI side panel listing all watchers in the active project with status, elapsed, model, last reply.
- **Position**: encouraging (awareness aid).
- **Exit ramp**: hide if not used.

### Phase 5 — Inter-watcher messaging + roles
- **Triggered by**: any concrete multi-agent workflow (spec review, outcome loop) the user wants to run repeatedly.
- `wp_ask(target, question, [wait])` and `wp_broadcast(question)` tools.
- Roles in `manifest.json` declare named system prompts per watcher (architect / spec-author / spec-reviewer / etc.).
- Cycle detection.
- **Position**: encouraging (capability extension; the model can't do this without the messaging primitive).
- **Exit ramp**: n/a — this is genuine capability the model lacks.

### Phase 6 — Memory & context hygiene
- **Triggered by**:
  - Pinned facts: user repeatedly re-pasting the same context into prompts.
  - Auto-summarisation: pi's built-in compaction is observed to be insufficient for project-level memory across sessions. (Within a session, pi already handles this — do not duplicate.)
  - Semantic recall: user asks for past replies that are no longer in context.
- Pinned facts: `/wp pin <fact>` — prepended to instructions sent via `wp_send`.
- Cross-session summary: optional rolling digest of project history in `<base>.shared.md`.
- Semantic recall: local vector store (sqlite + embeddings) over project history.
- **Position**: encouraging.
- **Exit ramp**: keep only the layer in active use.

### Phase 7 — Quality loops (outcome loop)
- **Triggered by**: observed under-critical self-assessment (Anthropic research already documents this for current-generation models, so this phase is justified to build proactively, but still start with the lightest variant).
- **Phase 7 thin**: a system-prompt nudge encouraging explicit self-critique before final answer.
- **Phase 7 encouraging**: `wp_grade(reply)` — explicit grader call (cheaper model via SDK) the agent can opt into.
- **Phase 7 controlling**: automatic draft → grade → revise loop wrapped around tier responses.
- **Exit ramp**: relax as model self-critique improves.

## Phases 8–9 — open menu (build on demand)

Only when there's a concrete user need. Each should still carry a GAFA/GAFI annotation when picked up.

- Cost & token rollups (cross-project, daily/weekly summaries).
- Cost caps with auto-pause.
- Approval gates for risky operations.
- Audit log search over `events.jsonl` aggregated across projects.
- Schedules / cron triggers.
- Mobile in / out (webhook, Telegram, GitHub issue, push notifications).
- Voice I/O.
- Branching conversations + merge.
- Project export to single-file report.
- Playbooks / recipes.

## Spec-review use case (powered by Phase 5)

Once watchers can call each other as tools, "spec review by a peer agent" is just config:

```
project: api-design
roles:
  - name: spec-author
    tier: hi
    system: "You draft technical specs in RFC style..."
  - name: spec-reviewer
    tier: hi
    system: "You critique specs for ambiguity, missing edge cases,
             unstated assumptions, and consistency with prior decisions
             in @decisions. Be ruthless but constructive."
  - name: implementer-perspective
    tier: med
    system: "You read specs as the engineer who'll build it. Flag
             anything underspecified for implementation."
```

Workflow:
1. You: `/wp send "draft a spec for the new auth flow"` → routes to `spec-author`.
2. `spec-author` writes the spec, ends with `wp_ask(spec-reviewer, "review this draft", wait=true)`.
3. `spec-reviewer` reads the draft, returns a critique.
4. `spec-author` revises, optionally `wp_broadcast` to both reviewers for a second pass.
5. Final spec lands in `shared.md @decisions`; you only see the polished result + the review trail in the audit log.

### Variations the same primitive enables
- **Adversarial pair**: an "advocate" and a "skeptic" debate a proposal until they converge or escalate to you.
- **Red team**: code goes to `coder`, then `security-reviewer` and `perf-reviewer` in parallel, results merged.
- **Three-of-five voting**: send the same question to N workers, take majority.
- **Translation chain**: spec → pseudocode → code → tests, each by a different role.

The unifying insight: once watchers can call each other as tools, you've built a **directed-graph workflow engine** where the nodes are LLM personas and the edges are messages. The extension is the runtime; the project's `manifest.json` becomes the workflow definition.

## Decisions taken (this revision)

- **Auto-classifier**: dropped from MVP. No evidence the model fails. Re-evaluate via Phase 2 only on observed mis-routing.
- **Auto-summarisation**: dropped from MVP. Pi already handles in-session context awareness via `ctx.getContextUsage()` and built-in compaction. Cross-session summary stays in Phase 6, evidence-triggered.
- **Concurrency modal**: dropped as a Phase 1 mandatory feature. Replaced by Phase 3's thin variant: agent gets `mid-flight` awareness and decides when to escalate to the user.
- **Observability**: pulled into Phase 1 (was Phase 8). Designed to be additive only — does not duplicate pi's session JSONL.
- **Reclassification feedback loop**: out of scope for this extension. Belongs in a separate harness-dev extension. See `TODO.md`.
- **Single vs multi pi session per project**: stick with multi-session (current pattern). Do not unify until coordination complexity proves it.
- **Phase 7 outcome loop**: keep in roadmap (Anthropic research justifies it pre-emptively for current models), but start with the thin variant.

## Suggested actual first step

Phase 0 + Phase 1 (with observability core), nothing else. Ship it, run for ~4 weeks across a few real projects, then let the event log determine which of phases 2–7 to tackle and at what level.
