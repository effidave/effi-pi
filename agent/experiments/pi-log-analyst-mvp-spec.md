# pi-log-analyst: MVP Specification

**Governing principles:** [Minimal Harness Principles](./minimal-harness-principles.md)  
**Full technical spec:** [pi-log-analyst-spec.md](./pi-log-analyst-spec.md)  
**Concern structure pattern:** [progressive-escalation-structure.md](./progressive-escalation-structure.md)  
**Version:** 0.1.0-mvp (revision 2)  
**Status:** Specification — Phase A clarification closed; Phase B implementation in progress

---

## 1. Purpose

`pi-log-analyst` closes the evidence loop in the Minimal Harness Principles: it gives an agent or engineer **awareness** (ACP-1a) of session problems, and provides **recommendations** (GAFI-6a-i) for harness improvements grounded in MHP.

This document is the governing MVP specification. It defines what is built in Phase 1, reviews all source documents against MHP, and resolves scope conflicts between them. For algorithms, schemas, and detailed mechanics, it references the full spec rather than duplicating.

On any conflict between this document and `pi-log-analyst-spec.md`, this MVP spec wins for Phase 1 scope.

---

## 2. MHP Review: Source Documents

### 2.1 auto-dream-notes.md

**Role:** Background research on memory-consolidation patterns (AutoDream). Inspired the architecture but is not a spec — it contains 48 open questions across correspondence, routine detection, anti-pattern classification, and memory consolidation use cases.

**MHP alignment:** AutoDream's own design is largely MHP-compliant (cheapest gate first → AP-2; forked read-only subagent → ACP-1b scoping; rollback on failure). No violations in the research itself.

**MVP decision: Out of scope.** The 48 open questions (Q1–Q48) must be answered before any use case from this document can be specced. The document is retained as background research. It does not feed into this MVP. **No edit to the file itself** — its research character is self-evident; prepending a status block would add maintenance overhead without value.

---

### 2.2 minimal-harness-principles.md

**Role:** Governing principles. Source of truth for all design decisions in this system.

**MVP decision:** No changes to the principles themselves. All design decisions below cite MHP codes explicitly. The previous filename `minimal-harness-principles copy.md` has been renamed to `minimal-harness-principles.md` (stable-name discipline per progressive-escalation-structure §5).

---

### 2.3 pi-log-analyst-spec.md

**Role:** Full technical spec for the log analyst package, covering parser, detectors, agent analysis, steer, extraction, recommendations, extension hooks, commands, and tools.

**MHP alignment — positive:**
- Deterministic default mode is thin (AP-4a, GAFA-5a-i): zero-cost evidence gathering
- `steer: false` and `runOnAgentEnd: false` defaults respect AP-2 (don't over-trigger)
- Steer requires agent-confirmed high-severity signals — appropriate gate before controlling intervention (GAFI-6a-iv)
- Candidate signal caveats on all REASONING_* signals respect AP-3 (don't act on heuristic evidence without confirmation)
- Harness recommendations cite MHP principle codes — traceable from signal to principle to action

**MHP issues found and resolved in this MVP:**

| # | Issue | Resolution (Phase A decision) |
|---|-------|-------------------------------|
| 1 | Default mode `"hybrid"` but Phase 1 has no agent detector — effective Phase 1 mode is deterministic | Default mode is **`"deterministic"`** in Phase 1; `"hybrid"` becomes default once Phase 2 ships the agent detector. Full spec §6.5 and §12.1 updated. |
| 2 | Harness recommendations placed in Phase 2, leaving Phase 1 with no actionable output (GAFI-6a-i) | Promote **simplified harness recommendations** to Phase 1: §10.1 mapping for non-candidate signals only. Phase-aware grading (§10.2) stays Phase 2. |
| 3 | Scope exceeds AP-4 minimal — 4 sophisticated REASONING_* heuristics (§11.2–§11.5) ship in Phase 1 producing only candidate signals that the recommendation engine ignores (Phase A Q1) | **Defer all 4 REASONING_* detectors to Phase 2** alongside the agent confirmer. Phase 1 ships the §11.1 trace **extractor only**, surfaced via `extract_reasoning_traces` and `/log-traces`. AP-4 (minimal) and AP-3 (don't act on heuristics without confirmation). |
| 4 | Manifest writer asymmetry — Phase 1 wrote `lastReviewedSessionId` but not `signalRecurrenceCounts`, leaving Phase 2 grading with no historical data (Phase A Q2) | **Phase 1 also increments `signalRecurrenceCounts` per signal type per run.** Cheap addition; Phase 2 grading works correctly from first run. |
| 5 | Signal → concern mapping undefined — recommendations and manifest updates are per-concern but no mapping existed (Phase A Q3) | **Hard-coded default mapping table** bundled as `signal-concerns.json` (see §6.4 below); overridable in Phase 2. |
| 6 | Steer specced before evidence it is needed (GAFI) | Steer remains a Phase 2+ stub — well-documented so it can be activated by changing a config value, but not shipped in Phase 1. Steer-dedup `pi.appendEntry` machinery (full spec §7.4) and `session_start` lifecycle hook are also Phase 2. |
| 7 | Tool/command surface too large for AP-4 minimal — 4 tools + 4 commands shipped (Phase A Q5) | **Trim to 3 tools + 2 commands** (see §6.5). Defer `list_session_signals`, `/log-signals`, `/log-report` until usage shows demand. |

---

### 2.4 progressive-escalation-structure.md

**Role:** Structural pattern guide for implementing MHP-compliant harness concerns. Directly implements GAFA/GAFI with additive, phase-labelled concern directories, SKILL.md templates, and extension templates.

**MHP alignment:** Excellent. No violations. The concern-manifest gap (§7.4) was correctly identified and is already addressed in the log analyst spec (§4.2.2 concern-state entries, §4.5 manifest reader, §6.4 manifest writer).

**MVP decision:** No changes. Document stands as the canonical structural guide. The concern manifest structure defined in §7.7 is adopted verbatim.

---

## 3. MVP Scope

### Phase 1 — included

| Feature | Rationale |
|---------|-----------|
| Session log parser (branch resolution, all entry types, error handling) | ACP-1a: can't detect signals without reading logs |
| Concern-state custom entry parsing → `SessionContext.concernPhases` | Needed for Phase 1 recommendations; cheap to add |
| Concern manifest reader (`~/.pi/agent/concerns/manifest.json`) | Additive; needed by Phase 2 grading; costs nothing in Phase 1 |
| Reasoning trace **extractor only** (§11.1 algorithm) | ACP-1a: makes raw reasoning evidence available; engineers and Phase 2 agent confirmer interpret it |
| Deterministic non-candidate detectors — ERR_*, LOOP_*, CONTEXT_*, COST_HIGH, BASH_ERROR_EXIT, THINKING_OFF, MODEL_SWITCH | ACP-1a: structural signals; no false-positive risk |
| Findings output — JSON + Markdown | ACP-1a: makes evidence accessible to engineer and agent |
| **Simplified harness recommendations** — §10.1 mapping, non-candidate signals only, default `autonomyGrade` verbatim, never `controlling` | GAFI-6a-i: gives engineer starting point to act; closes the feedback loop |
| Signal → concern mapping (`signal-concerns.json`) | Needed for per-concern manifest updates; bundled and overridable |
| Concern manifest writer (limited) — updates `lastReviewedSessionId` and increments `signalRecurrenceCounts` | Future-proofs Phase 2 phase-aware grading |
| Tools: `analyse_session_log`, `list_sessions`, `extract_reasoning_traces` | Minimal delivery surface |
| Commands: `/log-analyse`, `/log-traces` | Usability for the two most common operations |
| Test suite with fixtures (parser, detectors, trace extractor) | FUP-9: logging and analysis tools require testing |

### Phase 2 — deferred

| Feature | Reason |
|---------|--------|
| Reasoning trace heuristic detectors (REASONING_AWARENESS_GAP, REASONING_ABANDONED_PLAN, REASONING_RUMINATION, REASONING_CONTRADICTION_CANDIDATE) | AP-4 + AP-3: complex heuristics with no recommendation output until agent confirmation exists |
| Agent detector (§5.2) | Adds LLM cost; apply GAFA-5a-iii only after thin is insufficient |
| Hybrid mode (§5.3) | Requires agent detector |
| Candidate signal confirmation flow (`candidateSignalDisposition`) | Requires agent detector |
| Steer action (§6.1) | Controlling phase (GAFI-6a-iv); defer until evidence Phase 1 is insufficient |
| Steer-dedup persistence machinery (full spec §7.4) | Required only by steer |
| Live extension lifecycle hooks (`session_start`, `agent_end`, `session_shutdown`, `tool_result`) | No use in Phase 1 (no steer, no per-turn analysis); defer with the features that need them |
| Extract evidence action (§6.3) | Supporting; not core to MVP value |
| Full recommendation engine — §10.2 phase-aware grading, escalation thresholds, de-escalation | Requires multi-session data; needs full manifest writer |
| Full manifest writer (`escalationHistory`, `phase` updates) | Phase 2 grading depends on it |
| Additional tools/commands: `list_session_signals`, `/log-signals`, `/log-report` | Defer until usage demand observed |
| `localOnly` mode | Applies only when agent mode exists |
| Same-provider-family reviewer warning | Applies only when agent mode exists |

### Out of scope (no phase assigned)

| Feature | Reason |
|---------|--------|
| AutoDream / memory consolidation | 48 open questions; separate problem space |
| Multi-session aggregation dashboard (full spec §16 Phase 3) | Phase 3 |
| Correspondence reconciliation, routine detection, anti-pattern classification | AutoDream open questions not resolved |

---

## 4. Phase 1 Architecture

```
User or agent calls: analyse_session_log(sessionPath, config?)   [via registered pi tool]
        │
        ▼
┌──────────────────────┐
│  Log Ingestion       │  Read .jsonl → build SessionContext
│                      │  Branch resolution, entry parsing,
│                      │  concern-state entries, manifest reader,
│                      │  reasoning trace extraction (raw only)
└──────────┬───────────┘
           │
           ▼
┌──────────────────────┐
│  Deterministic       │  Pure functions: SessionContext → Signal[]
│  Signal Detection    │  Non-candidate only: ERR_*, LOOP_*, CONTEXT_*,
│                      │  COST_HIGH, BASH_ERROR_EXIT, THINKING_OFF, MODEL_SWITCH
│                      │  (No REASONING_* detectors in Phase 1)
└──────────┬───────────┘
           │
           ▼
┌──────────────────────────────────────────────────────────────┐
│  Action Dispatcher                                           │
│                                                              │
│  ┌──────────────────┐   ┌──────────────────────────────────┐ │
│  │  Write Findings  │   │  Simplified Harness              │ │
│  │  JSON + Markdown │   │  Recommendations                 │ │
│  │  (signals + raw  │   │  (non-candidate signals only;    │ │
│  │   trace excerpts)│   │   §10.1 mapping; signal→concern  │ │
│  │                  │   │   table; manifest update:        │ │
│  │                  │   │   lastReviewed + recurrenceCounts)│ │
│  └──────────────────┘   └──────────────────────────────────┘ │
└──────────────────────────────────────────────────────────────┘
```

**Deployment shape:** The package is installed as a pi extension that **registers tools and commands only**. It subscribes to **no lifecycle events** in Phase 1 (no `session_start`, no `agent_end`, no `session_shutdown`, no `tool_result`). Invocation is exclusively via tool call or slash command.

**No agent LLM calls. No steer. No live per-turn analysis.**

---

## 5. Phase 1 Config Default

The full `AnalystConfig` is defined in the full spec §6.5. Phase 1 default:

```json
{
  "pi-log-analyst": {
    "mode": "deterministic",
    "severityThreshold": "medium",
    "runOnAgentEnd": false,
    "runOnShutdown": false,
    "actions": {
      "steer": false,
      "writeFindings": true,
      "extractEvidence": false,
      "harnessRecommendations": true
    },
    "reasoning": {
      "extract": true,
      "includeInAgentReview": false,
      "maxTraceLength": 10000
    },
    "deterministic": {
      "loopRepeatThreshold": 3,
      "stallTurnThreshold": 4,
      "costThreshold": 0.50,
      "contextWindowFraction": 0.8
    }
  }
}
```

Note: `"mode": "deterministic"` is the Phase 1 default. The full spec's `"hybrid"` default applies once Phase 2 ships the agent detector.

---

## 6. Phase 1 Harness Recommendations (Simplified)

This is a subset of the full spec §10 engine, included in Phase 1.

### 6.1 What is included

- Apply the full spec §10.1 signal → principle mapping table to **non-candidate signals only** (Phase 1 emits no candidate signals — see §3).
- Each recommendation uses the `autonomyGrade` from §10.1 verbatim. **Phase 1 never emits `controlling`** (explicit invariant; if a future §10.1 row defaults to `controlling`, Phase 1 downgrades to `encouraging` and notes the downgrade in the recommendation body).
- Each recommendation's `principle` field draws from the closed vocabulary defined by full spec §5.2.4 `PrincipleCodeSchema`, identical to §A.1. All §10.1 codes (including `FUP-7` and `FUP-8`) are present in §A.1 — vocabulary is consistent.
- Look up the affected concern via `signal-concerns.json` (see §6.4).
- Consult `SessionContext.concernManifest` (if available) for the current phase of the affected concern. If the concern is at or above the recommended grade, note that the intervention is already applied.
- Emit one recommendation per distinct signal **type** detected (not per occurrence). If the same type fires N times, one recommendation covers all N with an occurrence count.
- After writing recommendations, update the manifest atomically:
  - Set `manifest[concern].lastReviewedSessionId = sessionId`.
  - Increment `manifest[concern].signalRecurrenceCounts[signalTypeId]` by 1 per distinct signal type detected for that concern in this run (not by occurrence count — by run).

### 6.2 What is excluded from Phase 1

- Candidate signals (REASONING_*) are not emitted in Phase 1 at all (see §3, Phase A decision Q1). The recommendation section of the markdown findings notes: *"Reasoning-trace heuristic signals and the recommendations they would produce are deferred to Phase 2 alongside the agent confirmer. Raw reasoning traces are still extracted (`extract_reasoning_traces` / `/log-traces`) for manual inspection."*
- Phase-aware escalation grading (full spec §10.2 escalation thresholds, de-escalation logic) — needs full manifest writer.
- Manifest fields beyond `lastReviewedSessionId` and `signalRecurrenceCounts` — `phase` and `escalationHistory` updates are Phase 2.
- Controlling-grade recommendations — never emitted in Phase 1.

### 6.3 Recommendation format

Each Phase 1 recommendation:

```
## Recommendation: {concern} ({severity}, {occurrenceCount} occurrence(s))

**Signal:** {signalId}
**Principle:** {principleCode} — {principle short description}
**Evidence:** {brief description of what triggered the signal}
**Recommended change ({autonomyGrade}):** {suggestedChange}
**Harness element:** {harnessElement}

---
*To escalate this concern through the progressive-escalation phases, see
[progressive-escalation-structure.md].*
```

### 6.4 Signal → concern mapping (`signal-concerns.json`)

Bundled with the package at `extensions/pi-log-analyst/signal-concerns.json`. Phase 1 uses this file as the sole source of signal→concern mapping. A configurable override mechanism is Phase 2.

| Signal | Concern |
|--------|---------|
| `ERR_TOOL_FAILURE`, `ERR_STOP_REASON_ERROR`, `BASH_ERROR_EXIT` | `tool-resilience` |
| `ERR_STOP_REASON_LENGTH`, `CONTEXT_NEAR_LIMIT`, `CONTEXT_COMPACTED` | `context-management` |
| `LOOP_TOOL_REPEAT`, `LOOP_STALL` | `loop-recovery` |
| `COST_HIGH` | `cost-control` |
| `THINKING_OFF` | `reasoning-quality` |
| `MODEL_SWITCH` | *(info only — no concern mapping; no recommendation)* |

Signals without a concern mapping (`MODEL_SWITCH`) appear in findings output but produce no recommendation and trigger no manifest update.

### 6.5 Phase 1 tools and commands

| Surface | Name | Purpose |
|---------|------|---------|
| Tool | `analyse_session_log` | Core entrypoint: parse → detect → write findings + recommendations |
| Tool | `list_sessions` | Discover session files without requiring path knowledge |
| Tool | `extract_reasoning_traces` | Surface raw `thinking` blocks (primary mechanism for trace evidence given REASONING_* detectors are deferred) |
| Command | `/log-analyse` | Run `analyse_session_log` on the current session |
| Command | `/log-traces` | Display reasoning traces from the current session in the TUI |

Deferred to Phase 2: `list_session_signals` (redundant with low-severity-threshold `analyse_session_log`), `/log-signals`, `/log-report`.

---

## 7. Phase 1 Package Structure

```
pi-log-analyst/
├── package.json
├── README.md
├── skills/
│   └── pi-log-analyst/
│       └── SKILL.md              ← tiered sections (Phase 1 = thin awareness)
├── extensions/
│   └── pi-log-analyst/
│       ├── index.ts              ← registerTool(), registerCommand() — no event subscriptions in Phase 1
│       ├── context-windows.json  ← static model context window table
│       ├── signal-concerns.json  ← signal → concern mapping (§6.4)
│       ├── ingestion/
│       │   ├── parser.ts         ← .jsonl → SessionContext (branch, entries)
│       │   ├── branch.ts         ← leaf resolution algorithm (full spec §4.1)
│       │   ├── reasoning.ts      ← ReasoningTrace[] extraction (§11.1 only)
│       │   └── manifest.ts       ← concern manifest reader + Phase 1 writer
│       ├── detection/
│       │   ├── index.ts          ← detector registry + runner
│       │   ├── error.ts          ← ERR_* detectors
│       │   ├── loop.ts           ← LOOP_* detectors
│       │   └── context.ts        ← CONTEXT_*, COST_HIGH, THINKING_OFF, MODEL_SWITCH
│       ├── output/
│       │   ├── findings.ts       ← JSON + Markdown writers
│       │   └── recommendations.ts ← simplified §10.1 mapping + manifest update
│       ├── tools.ts              ← tool registration (3 tools)
│       ├── commands.ts           ← command registration (2 commands)
│       └── __tests__/
│           ├── parser.test.ts
│           ├── detectors.test.ts
│           ├── reasoning.test.ts
│           └── fixtures/
```

**Phase 2 additions (no Phase 1 files modified):**

```
├── extensions/
│   └── pi-log-analyst/
│       ├── detection/
│       │   ├── reasoning-heuristics.ts  ← REASONING_* detectors (§11.2–11.5)
│       │   └── agent.ts                 ← agent detector
│       ├── output/
│       │   ├── steer.ts                 ← steer injection
│       │   └── extract.ts               ← evidence extraction
│       └── hooks/
│           └── extension.ts             ← live session lifecycle hooks
```

This mirrors the progressive-escalation additive pattern: Phase 1 directories are not modified when Phase 2 is added.

---

## 8. SKILL.md Structure (Phase 1 = thin)

The package's SKILL.md starts at Phase 1 (thin awareness) with stubs for later phases:

```markdown
---
name: pi-log-analyst
description: Analyse pi session logs for quality signals and harness improvement opportunities.
---

# Pi Log Analyst

<!-- ═══ PHASE 1 (THIN): Awareness ════════════════════════════════ -->
## Context
[What the tool does, when to use it, where session files live,
 what each signal type means. Purely informational.]

<!-- ═══ PHASE 2 (ENCOURAGING: language) — STUB ══════════════════ -->
## Good Practice
<!-- Activate when: thin alone is insufficient across ≥5 sessions -->

<!-- ═══ PHASE 3 (ENCOURAGING: tools) — STUB ══════════════════════ -->
## Available Tools
<!-- Activate when: encouraging-language still insufficient across ≥2 sessions -->

<!-- ═══ PHASE 4 (CONTROLLING) — STUB ═════════════════════════════ -->
## Required Protocol
<!-- DO NOT activate without evidence Phases 1–3 are insufficient -->
```

---

## 9. Acceptance Criteria (Phase 1)

| # | Criterion |
|---|-----------|
| 1 | Given a valid `.jsonl` session file, `analyse_session_log` returns an `AnalysisResult` with no runtime errors |
| 2 | Branch resolution correctly identifies the active leaf in a branched session, including sessions with injected `custom_message` entries |
| 3 | All non-candidate signals (ERR_TOOL_FAILURE, ERR_STOP_REASON_ERROR, ERR_STOP_REASON_LENGTH, LOOP_TOOL_REPEAT, LOOP_STALL, CONTEXT_NEAR_LIMIT, CONTEXT_COMPACTED, COST_HIGH, BASH_ERROR_EXIT, THINKING_OFF, MODEL_SWITCH) are detected in synthetic fixture sessions |
| 4 | Reasoning trace extractor (§11.1) returns all `thinking` blocks on the active branch with correct metadata; surfaced via `extract_reasoning_traces` and `/log-traces` |
| 5 | No REASONING_* signals are emitted in Phase 1 (negative test) |
| 6 | Findings written as valid JSON and readable Markdown |
| 7 | Harness recommendations emitted for non-candidate signals, citing MHP principle codes from the closed vocabulary; `autonomyGrade` taken verbatim from §10.1; never emits `controlling` |
| 8 | Signal → concern mapping resolved from `signal-concerns.json`; signals without a mapping (e.g. `MODEL_SWITCH`) produce no recommendation |
| 9 | Concern manifest is read before analysis if present; both `lastReviewedSessionId` and `signalRecurrenceCounts` are updated after writing recommendations |
| 10 | Manifest update is atomic (temp-file rename); failure emits warning but does not crash |
| 11 | A session with no detectable signals produces an empty signal list (no false positives on normal sessions) |
| 12 | Parse warnings surfaced in output for malformed/unknown entries; no crash |
| 13 | No LLM API calls made during Phase 1 analysis |
| 14 | Extension registers tools and commands only — no lifecycle event handlers attached |
| 15 | `list_sessions` discovers session files in `~/.pi/agent/sessions/` without requiring path knowledge |

---

## 10. What Changes in the Source Documents

This MVP spec does not replace the source documents; they remain as detailed references. The following reconciliations apply (all completed in Phase B):

| Document | Reconciliation |
|----------|---------------|
| `pi-log-analyst-spec.md §6.5` | Default `mode` changed to `"deterministic"` (Phase 1) with note that `"hybrid"` becomes default once Phase 2 ships the agent detector |
| `pi-log-analyst-spec.md §12.1` | Default config `"mode": "deterministic"` |
| `pi-log-analyst-spec.md §10.2` | Phase note added: §10.2 is Phase 2; Phase 1 emits §10.1 default `autonomyGrade` verbatim and never `controlling` |
| `pi-log-analyst-spec.md §16` | Phase 1/Phase 2 lists rewritten to match this MVP scope (REASONING_* deferred to Phase 2; manifest writer split; lifecycle hooks Phase 2; tool/command surface trimmed) |
| `minimal-harness-principles copy.md` | Renamed to `minimal-harness-principles.md`; references in this spec and `pi-log-analyst-spec.md` updated |
| `auto-dream-notes.md` | Untouched — out of scope; research character is self-evident |
| `progressive-escalation-structure.md` | Untouched — no MHP issues |

---

## 11. Implementation Status

Last updated: 2026-05-14.

### Status by stage

| Stage | Status | Notes |
|---|---|---|
| Source-document review against MHP | ✅ Complete | See §2 |
| MVP scope decisions (Phase A clarification) | ✅ Complete | 10 questions resolved |
| Spec reconciliation (Phase B implementation) | ✅ Complete | This document + full spec §6.5/§10.2/§12.1/§16; principles file renamed |
| Package code | ✅ **Complete** | Implemented at `C:\Users\DavidSant\Projects\pi-log-analyst\` |
| Test suite | ✅ **Complete** | 28/28 passing via `node --test --experimental-strip-types` |
| Code review (med-tier) | ✅ **Complete** | One bug fixed (`listSessions` session-header timestamp precedence); rest accepted |
| Package release (`@earendil-works/pi-log-analyst` v0.1.0) | ❌ Not started | Local-only; not yet published to npm |
| Installation in user's pi (`~/.pi/agent/extensions/pi-log-analyst`) | ❌ Not started | Symlink/copy step deferred to user |

### Phase 1 build checklist (code) — **all complete**

**Ingestion**
- [x] `parser.ts` — `.jsonl` reader, all entry types, error handling per full spec §4.2.1
- [x] `branch.ts` — leaf resolution algorithm (full spec §4.1)
- [x] `reasoning.ts` — `ReasoningTrace[]` extraction (§11.1 algorithm only; no detectors)
- [x] `manifest.ts` — concern manifest reader + Phase 1 limited writer (`lastReviewedSessionId`, `signalRecurrenceCounts`)
- [x] Concern-state custom entry parsing → `SessionContext.concernPhases`

**Detection (non-candidate signals only)**
- [x] `error.ts` — `ERR_TOOL_FAILURE`, `ERR_STOP_REASON_ERROR`, `ERR_STOP_REASON_LENGTH`
- [x] `loop.ts` — `LOOP_TOOL_REPEAT`, `LOOP_STALL` (incl. join algorithm §5.1.6)
- [x] `context.ts` — `CONTEXT_NEAR_LIMIT`, `CONTEXT_COMPACTED`, `COST_HIGH`, `BASH_ERROR_EXIT`, `THINKING_OFF`, `MODEL_SWITCH`
- [x] Detector registry + runner (`detection/index.ts`)

**Output**
- [x] `findings.ts` — JSON + Markdown writers
- [x] `recommendations.ts` — simplified §10.1 mapping; `signal-concerns.json` resolution; manifest update

**Surface**
- [x] `tools.ts` — register `analyse_session_log`, `list_sessions`, `extract_reasoning_traces` (in `index.ts`)
- [x] `commands.ts` — register `/log-analyse`, `/log-traces` (in `index.ts`)
- [x] `index.ts` — extension entrypoint (registers tools + commands; **no** lifecycle subscriptions)

**Bundled data**
- [x] `signal-concerns.json` (§6.4 mapping table)
- [x] `context-windows.json` (full spec §5.1.3 fallback table)

**Tests (FUP-9)**
- [x] `parser.test.ts` — 8 tests: valid sessions, malformed lines, branched sessions, `custom_message` traversal, multiple-leaf warning
- [x] `detectors.test.ts` — 14 tests: positive + negative case for each non-candidate signal; explicit no-REASONING_* negative
- [x] `reasoning.test.ts` — 6 end-to-end tests covering analyse orchestrator, manifest read/write, recurrence increment, concern-phase "already applied" annotation
- [x] `fixtures/builder.ts` — synthetic `.jsonl` session builder

**Package**
- [x] `package.json` with pi manifest entries
- [x] `README.md`
- [x] `SKILL.md` (Phase 1 “thin” section + stubs for Phases 2–4 per §8)
- [x] `.gitignore`

### Phase 2 backlog

Nothing in Phase 2 is built. See §3 “Phase 2 — deferred” for the full list. Phase 2 work cannot start until Phase 1 has been used in real sessions and accrues at least one session of recurrence data (otherwise §10.2 phase-aware grading has nothing to grade against).

### Acceptance test status

All 15 criteria in §9 are covered by automated tests in the test suite. None are blocked by spec gaps.

### Known follow-ups (not blocking v0.1)

- Decide whether to publish to npm as `@earendil-works/pi-log-analyst@0.1.0`, or use the package via local symlink into `~/.pi/agent/extensions/`.
- The extension API import in `index.ts` uses a local minimal type shape so tests don't require the SDK; production install must have `@earendil-works/pi-coding-agent` available.
- `@sinclair/typebox` is a peer dependency; the consumer must install it.

---

## 12. References

- [Minimal Harness Principles](./minimal-harness-principles.md) — governing philosophy; all principle codes
- [pi-log-analyst-spec.md](./pi-log-analyst-spec.md) — full algorithms, schemas, signal catalogue, agent mode spec, Phase 2+ detail
- [progressive-escalation-structure.md](./progressive-escalation-structure.md) — concern directory structure, SKILL.md template, extension template, escalation thresholds
- [auto-dream-notes.md](./auto-dream-notes.md) — AutoDream background research; open questions Q1–Q48
