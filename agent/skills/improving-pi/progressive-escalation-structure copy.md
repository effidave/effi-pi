# Progressive Escalation Structure for Harness Customisations

**Context:** This document provides structural guidance for building pi harness customisations (skills, extensions, packages) that can progress through the graded autonomy phases defined in [Minimal Harness Principles](./minimal-harness-principles.md) — specifically Principles 4, 5 (GAFA), and 6 (GAFI) — without requiring total rewrites when escalating to more controlling phases.

---

## The Core Problem

GAFA (P5) and GAFI (P6) each define a 4-level escalation:

```
thin → encouraging (language) → encouraging (tools) → controlling
```

Naïvely written customisations collapse all four levels into one undifferentiated narrative, making later escalation require a rewrite rather than an additive change. The solution is to treat each phase as a **discrete, separately-addressable layer** from the very first implementation, even when higher-phase layers are empty or commented-out stubs.

---

## 1. Map pi Component Types to Their Natural Phase Roles

| Component | Thin (P4a / P5a-i / P6a-i) | Encouraging-language (P5a-ii / P6a-ii) | Encouraging-tools (P5a-iii / P6a-iii) | Controlling (P5a-iv / P6a-iv) |
|-----------|------|------|------|------|
| **SKILL.md** | Evidence / context section | Good-practice framing section | Tool-description section | Required-protocol section (initially stub) |
| **Extension `before_agent_start`** | — | Append positive-values text to system prompt | Mention tools positively | Append mandatory directives |
| **Extension `registerTool()`** | Register observability tool (read-only) | Description uses enabling language | Description uses quality-values framing | Description says "required" |
| **Extension `tool_call`** | — | — | — | Block prohibited actions / enforce gate |
| **Extension `context`** | — | — | — | Inject reminders into every turn |
| **Prompt template** | Template to invoke concern manually | — | — | Template enforces required protocol |
| **AGENTS.md / system prompt** | Basic awareness note | Encouraging guideline bullet | Tool reference | Mandatory rule |

The key observation: **the same tool, the same section, the same event hook evolves in place**. The name and structure stay stable; only the framing and the return values change.

---

## 2. Canonical File Structure for a Concern

Every concern (e.g. "testing", "security-review") should be a self-contained directory:

```
~/.pi/agent/
├── skills/
│   └── {concern}/
│       ├── SKILL.md                  ← tiered sections (see §3)
│       ├── tools/
│       │   └── check.sh              ← awareness/remediation script (stable name)
│       └── docs/
│           └── reference.md          ← optional deep reference
└── extensions/
    └── {concern}.ts                  ← OR {concern}/index.ts (layered hooks, see §4)
```

And optionally:

```
~/.pi/agent/prompts/{concern}.md      ← prompt template
```

---

## 3. SKILL.md Template: Tiered Sections

Write every SKILL.md with all four phase sections from day one. Sections that are not yet active are clearly marked as stubs, but they are **present and in the right location** so escalation is purely additive:

```markdown
---
name: {concern}
description: {specific description}
---

# {Concern}

<!-- ═══ PHASE 1 (THIN): Awareness ═══════════════════════════════
     Purpose: make evidence of the problem available (ACP 1a).
     Language: factual, neutral. No prescription.
-->
## Context

[Evidence and signals that the problem exists. Where to look.
 What a relevant tool call/output looks like. Paths, commands,
 links to logs. Purely informational.]


<!-- ═══ PHASE 2 (ENCOURAGING: language) ═════════════════════════
     Purpose: encourage through values and aims (GAFA 5a-ii, GAFI 6a-ii).
     Language: positive ("good practice", "quality work involves...").
     NOT mandatory. NOT "you must". Add content here at Phase 2.
-->
## Good Practice

<!-- PHASE 2 STUB - activate when encouraging language is needed -->


<!-- ═══ PHASE 3 (ENCOURAGING: tools) ════════════════════════════
     Purpose: focused tools for quality-interested agents (GAFA 5a-iii, GAFI 6a-iii).
     Language: "helps agents who want to...", "enables quality-focused...".
     Describe tools positively, not as requirements.
-->
## Available Tools

<!-- PHASE 3 STUB - activate when tooling is introduced -->


<!-- ═══ PHASE 4 (CONTROLLING) ════════════════════════════════════
     Purpose: mandatory constraint (GAFA 5a-iv, GAFI 6a-iv).
     Language: "you must", "required before", "always".
     Only activate after Phases 1-3 have been tried and found insufficient.
-->
## Required Protocol

<!-- PHASE 4 STUB - DO NOT activate without evidence Phases 1-3 are insufficient -->
```

**Why this works:** When you escalate to Phase 2, you fill in `## Good Practice` without touching `## Context`. When you escalate to Phase 4, you fill in `## Required Protocol` without rewriting the earlier sections. The structure is additive.

---

## 4. Extension Template: Layered, Named Blocks

Every concern's extension should structure its hooks into the same four named blocks. Unused blocks are present but empty (or clearly commented):

```typescript
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";

// ── Concern configuration ────────────────────────────────────────────────────
// Change `phase` to activate the appropriate layers.
// Prefer activating only what is needed. Higher phases remain as stubs.
const CONCERN = {
  name: "testing",
  phase: "thin" as "thin" | "encouraging-language" | "encouraging-tools" | "controlling",
};

// ── Phase 2: encouraging language (values, aims) ─────────────────────────────
// Framing is kept separate from Phase 4 mandatory language.
// Swap to PHASE4_TEXT (not merge with it) when escalating.
const PHASE2_TEXT = `
When completing coding tasks, consider verifying your changes with tests.
Quality engineers run tests to catch regressions before they affect others.
`.trim();

// ── Phase 4: mandatory directive ─────────────────────────────────────────────
// Written now, not used until phase === "controlling".
const PHASE4_TEXT = `
You must run the test suite (use check_tests) before any commit or file write
that changes production code. Do not skip this step.
`.trim();

export default function (pi: ExtensionAPI) {

  // ══ PHASE 1 (THIN): register observability tool ═══════════════════════════
  // Always active. Name is stable across all phases.
  pi.registerTool({
    name: "check_tests",
    label: "Check Tests",
    // Description evolves with phase — update when escalating.
    description:
      CONCERN.phase === "controlling"
        ? "Required: run the test suite. Must be called before committing."
        : CONCERN.phase.startsWith("encouraging")
        ? "Helps quality-focused agents verify correctness before committing."
        : "Run the test suite and return pass/fail summary.",
    parameters: Type.Object({}),
    async execute(_id, _params, _signal, _onUpdate, _ctx) {
      // ... implementation ...
      return { content: [{ type: "text", text: "Tests: ..." }], details: {} };
    },
  });

  // ══ PHASE 2 (ENCOURAGING: language): inject positive framing ══════════════
  if (CONCERN.phase === "encouraging-language"
   || CONCERN.phase === "encouraging-tools"
   || CONCERN.phase === "controlling") {
    pi.on("before_agent_start", async (event, _ctx) => {
      const text = CONCERN.phase === "controlling" ? PHASE4_TEXT : PHASE2_TEXT;
      return { systemPrompt: event.systemPrompt + `\n\n${text}` };
    });
  }

  // ══ PHASE 3 (ENCOURAGING: tools): surface tool in system prompt ═══════════
  // (check_tests is already registered above; here we can add promptSnippet
  //  or additional tools if needed when encouraging-tools is active)

  // ══ PHASE 4 (CONTROLLING): enforce gates ══════════════════════════════════
  // STUB — activate only when evidence confirms Phases 1-3 insufficient.
  if (CONCERN.phase === "controlling") {
    // Track whether check_tests was called this turn
    const calledThisTurn = new Set<string>();

    pi.on("agent_start", async () => { calledThisTurn.clear(); });

    pi.on("tool_result", async (event) => {
      if (event.toolName === "check_tests") calledThisTurn.add("called");
    });

    pi.on("tool_call", async (event) => {
      if (event.toolName === "bash"
        && event.input.command?.includes("git commit")
        && !calledThisTurn.has("called")) {
        return { block: true, reason: "check_tests must be called before committing." };
      }
    });
  }
}
```

**Key principle:** `PHASE2_TEXT` and `PHASE4_TEXT` are **separate string constants**, not merged. Escalating to Phase 4 means switching which constant is injected — it does not overwrite the Phase 2 text. The `tool_call` block is a complete, self-contained stub un-gated by changing `phase`.

---

## 5. The Five Structural Properties That Enable Progressive Escalation

These should be deliberate design decisions from the very first implementation of any concern:

**1. Stable names across all phases.**
The tool name, skill name, command name — none of these change when you escalate. The model builds associations with names. If names change, learned habits break and you have effectively done a rewrite.

**2. Separate the *what* from the *how strongly*.**
The "what" (run the test suite) stays constant. The "how strongly" (observe → encourage → mandate) is the only thing that changes. Never embed these two in the same sentence if you can avoid it. Phase 2 framing and Phase 4 framing should be separate constants or separate sections.

**3. All four phase slots exist from Phase 1.**
Even if a section is a stub comment, it reserves the location. When the time comes to escalate, there is no structural surgery required — only content is added.

**4. Escalation is additive, not substitutive.**
Earlier-phase content is not deleted when a later phase is activated. Phase 1 context is still valid when Phase 4 enforcement is added. Phase 2 encouragement can coexist with Phase 4 gates (the positive values framing helps the model understand *why* the gate exists).

**5. The phase level is explicit and located in one place.**
In the extension, `CONCERN.phase` is a single named constant. In SKILL.md, phase-label comments make it obvious where the customisation currently sits. Anyone reading the file should immediately know which phase is active and which stubs are not yet needed.

---

## 6. Packaging Concerns for Reuse

When bundling a concern as a pi package (for sharing or project-level deployment), the package structure mirrors the single-concern directory, with the `pi` manifest making the phase explicit:

```json
{
  "name": "pi-concern-testing",
  "keywords": ["pi-package"],
  "pi": {
    "extensions": ["./extension/index.ts"],
    "skills": ["./skills"],
    "prompts": ["./prompts"]
  },
  "pi-concern": {
    "phase": "thin",
    "concern": "testing"
  }
}
```

The `phase` value acts as a single dial for the whole concern. The package consumer changes the phase value; the extension reads it at startup to activate the appropriate layers.

---

## 7. Connecting to Session Log Evidence (Link to FUP-9)

The decision of *when* to escalate a concern's phase should be evidence-driven, not arbitrary. This connects to Principle FUP-9: the harness should be supported by logging and analysis tools. See [pi-log-analyst-spec.md](./pi-log-analyst-spec.md) for the full analysis tooling spec.

Some of these connections are already present in both documents without any further work (§7.1–7.3). One connection requires a small addition to both this structure and the log analyst spec (§7.4). The evidence thresholds (§7.5) give practical guidance on when to act. One connection is a bonus consequence of a design decision already made (§7.6).

### 7.1 The `autonomyGrade` field maps directly to phase names

The log analyst's `HarnessRecommendationSchema` includes an `autonomyGrade` field (`thin` | `encouraging` | `controlling`). This vocabulary is intentionally identical to the phase names in this document. A log analyst recommendation of `autonomyGrade: "encouraging"` for a concern currently at `phase: "thin"` is a direct signal to escalate.

### 7.2 Signal types map to concern names

The log analyst signal catalogue (e.g. `REASONING_AWARENESS_GAP`, `LOOP_STALL`, `ERR_TOOL_FAILURE`) maps to GAFA/GAFI principle codes. The harness-recommendation table in the spec (§10.1) maps each signal to a principle code and default autonomy grade. This gives a structured path from "signal detected in log" to "which concern's phase to escalate, and to which level".

### 7.3 Recurrence across sessions is the escalation trigger

The spec notes (§10.2) that escalation to `controlling` requires confirmed signal recurrence across sessions. This matches the intent of the principles: a single occurrence may reflect a transient issue; recurrence after an intervention at a lower phase is the evidence that a higher phase is warranted. Multi-session aggregation (Phase 3 of the log analyst spec) provides this tracking infrastructure automatically.

### 7.4 The concern's current phase as queryable state (the one gap to fill)

The existing log analyst spec has no mechanism for the analyst to know *what phase a concern is currently at*. Without this, the recommendation engine can only say "the signal suggests a `thin` intervention" — it cannot say "this concern is already at `encouraging`, the signal is persisting, escalation to `controlling` is warranted." Filling this gap requires a small addition to both this structure and the log analyst spec.

**In the concern's extension:** persist the current phase via `pi.appendEntry`:

```typescript
// Call this whenever CONCERN.phase changes (e.g. in session_start after loading config)
pi.appendEntry("concern-state", {
  concern: CONCERN.name,
  phase: CONCERN.phase,
  since: new Date().toISOString(),
});
```

**In the log analyst spec:** two small additions are needed:
- **§4.2 parser entry types:** handle `custom` entries with `customType === "concern-state"` and surface them in `SessionContext` as a `concernPhases: Record<string, { phase: string; since: string }>` map.
- **§10 recommendation engine:** before emitting a recommendation, look up the concern's current phase from `concernPhases`. If the current phase already matches or exceeds the recommended `autonomyGrade`, note that the intervention has already been applied and focus the recommendation on recurrence evidence instead.

With both additions in place, the full feedback loop closes:

**log analyst detects signal → recommends phase escalation → harness updates `CONCERN.phase` → analyst reads new phase → tracks whether signal recurs → recommends further escalation if needed**

The log analyst also gains the ability to detect *de-escalation* opportunities: if a concern has been at `controlling` for many sessions with no recurrence of the target signal, it can recommend stepping back to `encouraging`.

### 7.5 Evidence thresholds for each phase transition

As a practical guide, derived from §10.2 of the log analyst spec and Principles P5/P6:

| Transition | Evidence required |
|------------|-------------------|
| thin → encouraging-language | Signal confirmed in ≥ 1 session after Phase 1 was in place for ≥ 5 sessions |
| encouraging-language → encouraging-tools | Signal persists in ≥ 2 sessions after Phase 2 was applied |
| encouraging-tools → controlling | Signal persists in ≥ 3 sessions after Phase 3 was applied; agent reviewer confirms signal is genuine (not false-positive) |

These are indicative defaults. Severity matters: a `critical`-severity confirmed signal may justify faster escalation.

### 7.6 Naming discipline does double duty

The stable-names property from §5 (Principle 1: stable names across all phases) and the `harnessElement` field in the log analyst's `HarnessRecommendationSchema` are already aligned without any extra work. If a concern's tool is named `check_tests` from Phase 1, the log analyst's recommendation will reference that name in `harnessElement` and `suggestedChange`. The engineer can act on the recommendation without any further disambiguation.

This means the naming discipline delivers two independent benefits:
- It makes phase escalation non-destructive (the model's learned associations with the tool name survive the escalation)
- It makes log analyst recommendations directly actionable (the recommended change names the exact artefact to modify)

Neither benefit requires the other, but both follow from the same discipline applied once.

### 7.7 Cross-session concern state: the concern manifest

The `pi.appendEntry` approach in §7.4 is within-session state: the log analyst, when parsing a session file, can see what phase a concern was at *during that session*. That is useful but limited. It cannot answer: *"was the previous recommendation already acted on, and for how long?"* — because that requires knowledge of what happened across all prior sessions, not just the current one.

What is also needed is a **cross-session persistent record** of concern state — a concern manifest. This is the separate mechanism the `pi.appendEntry` approach does not replace.

**Recommended location:** `~/.pi/agent/concerns/manifest.json`

**Structure:**

```json
{
  "testing": {
    "phase": "encouraging-language",
    "since": "2026-05-10",
    "escalationHistory": [
      {
        "from": "thin",
        "to": "encouraging-language",
        "date": "2026-05-10",
        "triggerSessionId": "019e237e-..."
      }
    ],
    "signalRecurrenceCounts": {
      "LOOP_STALL": 3,
      "ERR_TOOL_FAILURE": 1
    },
    "lastReviewedSessionId": "019e237e-..."
  }
}
```

The two mechanisms serve complementary, non-overlapping purposes:

| Mechanism | Scope | Answers |
|-----------|-------|---------|
| `pi.appendEntry("concern-state", ...)` | Within a single session | What phase was this concern at when this session ran? |
| Concern manifest file | Across all sessions | What is the full escalation history? Was the previous recommendation acted on, and for how long? |

Without the manifest, the Phase 3 multi-session aggregation in the log analyst has to reconstruct escalation history by scanning all previous session files and replaying their `concern-state` appendEntries — expensive and fragile. With it, the analyst has a single authoritative source for cross-session decisions.

**How the manifest is maintained:**
- The concern's extension writes to the manifest on `session_start` (to record the current phase) and whenever `CONCERN.phase` changes.
- The log analyst reads the manifest before generating recommendations, and updates `lastReviewedSessionId` and `signalRecurrenceCounts` after each analysis run.
- The engineer updates `phase` and `escalationHistory` when acting on a recommendation (or this can be done by a future log analyst action once auto-application is supported in v0.2 of the spec).

**Required addition to the log analyst spec:** §4 (ingestion) should include a manifest reader alongside the session parser, and §10 (recommendation engine) should consult `escalationHistory` and `signalRecurrenceCounts` from the manifest rather than deriving them from session scans. §6.4 (harness recommendations action) should update `lastReviewedSessionId` and `signalRecurrenceCounts` after writing recommendations.
