# pi-log-analyst: Package Specification

**Version:** 0.1.0-draft  
**Status:** Specification (revision 2)  
**Author:** Generated 2026-05-13

---

## 1. Purpose

`pi-log-analyst` is a pi package that analyses pi session logs (`.jsonl` files) to surface signals of problems, quality issues, and improvement opportunities. It supports three analysis modes:

- **Deterministic** — fast keyword/pattern matching against log events with no LLM cost
- **Agent** — an LLM reviews selected log segments for nuanced interpretation
- **Hybrid** — deterministic filtering narrows the log to high-signal events; an agent then reviews those

Based on findings, the package can take a range of configurable actions: steering the originating session, writing findings to files, extracting raw evidence, or producing harness-improvement recommendations grounded in the [Minimal Harness Principles](./minimal-harness-principles.md).

A particular priority is accessing and analysing **reasoning traces** (`thinking` content blocks) produced by models that expose their chain-of-thought.

---

## 2. Scope

### In scope
- Reading and parsing pi session `.jsonl` files (all entry types)
- Extracting and analysing `thinking` content blocks from assistant messages
- Deterministic signal detection (keyword/regex/structural patterns)
- Agent-based log review (using an LLM to review a log excerpt or full session)
- Hybrid: deterministic pre-filter → agent deep-dive
- Action dispatch: steering, file output, evidence extraction, harness recommendations
- Running as: (a) a live extension in the originating session, or (b) an offline mode against arbitrary session files via pi commands or tools
- Structured output of findings in machine-readable format (JSON/JSONL)

### Out of scope (v0.1)
- Real-time streaming analysis (log tailing)
- Multi-session aggregation / trend dashboards
- Automatic harness patching (recommendations only, no writes to harness files)
- GUI / browser frontend

---

## 3. Architecture

```
┌─────────────────────────────────────────────────────────────────────┐
│  pi-log-analyst                                                     │
│                                                                     │
│  ┌─────────────┐    ┌──────────────────┐    ┌───────────────────┐  │
│  │  Log        │    │  Signal          │    │  Action           │  │
│  │  Ingestion  │───▶│  Detection       │───▶│  Dispatcher       │  │
│  │             │    │  (Det/Agent/     │    │                   │  │
│  │  - parse    │    │   Hybrid)        │    │  - steer          │  │
│  │    .jsonl   │    │                  │    │  - write-findings │  │
│  │  - extract  │    │  ┌────────────┐  │    │  - extract-events │  │
│  │    thinking │    │  │Reasoning   │  │    │  - recommend      │  │
│  │  - build    │    │  │Trace       │  │    │    harness        │  │
│  │    context  │    │  │Analyser    │  │    │                   │  │
│  └─────────────┘    │  └────────────┘  │    └───────────────────┘  │
│                     └──────────────────┘                           │
│                                                                     │
│  ┌────────────────────────┐    ┌──────────────────────────────┐   │
│  │  Extension             │    │  Offline / tool-invoked mode │   │
│  │  (live session hooks)  │    │  (tools + commands only)     │   │
│  └────────────────────────┘    └──────────────────────────────┘   │
└─────────────────────────────────────────────────────────────────────┘
```

### 3.1 Deployment modes

| Mode | How invoked | Session access |
|------|-------------|----------------|
| **Live extension** | Loaded as a pi package extension; hooks into active session events | `ctx.sessionManager` (pi SDK) + direct file reads |
| **Tool-invoked** | The LLM calls `analyse_session_log` during any session | Direct `.jsonl` file reads |
| **Command-invoked** | User runs `/log-analyse` or `/log-analyse-file <path>` | Direct `.jsonl` file reads |

> **Pi SDK references:** The extension uses the pi Extension API (`@earendil-works/pi-coding-agent`). Key APIs used:
> - `pi.on("agent_end", ...)`, `pi.on("tool_result", ...)`, `pi.on("session_shutdown", ...)` — event subscriptions
> - `pi.sendMessage({ content, display: true }, { deliverAs: "steer" })` — session steering
> - `pi.appendEntry("pi-log-analyst", data)` — persistent extension state
> - `pi.registerTool(...)`, `pi.registerCommand(...)` — tool and command registration
> - `ctx.sessionManager.getSessionFile()`, `ctx.sessionManager.getBranch()` — session access
>
> These APIs are documented in the [pi extensions documentation](https://github.com/earendil-works/pi-mono). Implementation must verify API availability at build time.

---

## 4. Log Ingestion

### 4.1 Session Tree Structure

Pi sessions are stored as JSONL files with a **tree structure**: entries link to their parent via `parentId`. A session can branch (e.g., via `/fork` or `/tree` navigation), creating multiple paths through the same file. The **branch** (also called the active path or leaf path) is the sequence of entries from the root to the current leaf — i.e., the conversation as the model last experienced it. Entries not on the active branch are historical alternatives.

**Turn definition:** A *turn* is one complete assistant response — one `message` entry with `role: "assistant"`. A single user message can produce many turns in an agentic tool loop (each round of LLM-call → tool-results → next LLM-call is one turn). `LOOP_STALL` and `LOOP_TOOL_REPEAT` are counted in turns, not in user-assistant exchange pairs.

**Leaf resolution (offline mode):** In offline mode (reading a `.jsonl` file directly), no runtime pi state is available. The active leaf must be inferred from the file's entry graph. The algorithm works over **conversation entries only** — defined as entries with types in: `message`, `compaction`, `branch_summary`, `model_change`, `thinking_level_change`, `label`, `session_info`. Entries with `type: "session"` (the file header, which has no `id`/`parentId`) and entries with `type: "custom"` or `type: "custom_message"` (extension-injected state and messages, including steers from this package) are excluded from both the candidate set and the parentId reference set. This prevents extension state entries and steer messages from masking the real conversation endpoint.

The algorithm:

1. Build a `Map<id, entry>` for ALL entries (including `custom_message`) to support traversal. Build a parallel map covering conversation entries only.
2. Build a `Set<parentId>` of all `parentId` values that appear in **all entry types** (including `custom_message`), so that an assistant message whose `parentId` points to a steer entry is correctly seen as "has a parent" and the steer's parent (the pre-steer assistant message) is not falsely treated as a leaf candidate.
3. The active leaf is any **conversation entry** whose `id` does **not** appear in that full `Set<parentId>`.
4. If there is exactly one such entry, that is the active leaf.
5. If there are multiple candidate leaves, choose the **most recently timestamped** and emit a `ParseWarning`: `"Multiple leaf candidates found; using most recent by timestamp. Other branches ignored."`
6. Walk from the chosen leaf to the `null` root via `parentId`, looking up each `parentId` in a **traversal map** that includes ALL entry types (including `custom` and `custom_message`), so the walk can traverse through injected steer messages without breaking. Collect only conversation entries during the walk (skip `custom` and `custom_message` entries encountered mid-chain). Reverse the collected conversation entries to produce the active branch (root → leaf order).

   **Missing parentId policy:** If during the walk a `parentId` is non-null but absent from the traversal map (corrupt entry or unknown future type), emit a `ParseWarning`: `"Branch walk: parentId <id> not found; treating last resolved entry as branch root. Branch may be incomplete."` Then stop the walk and use the entries collected so far (reversed) as the branch. All signals from this point are computed on the partial branch; the `parseWarnings` array in the analysis output will indicate truncation.

> **Why the traversal map must include `custom_message`:** When a steer is injected via `pi.sendMessage()`, the model's next response has `parentId` = the steer entry's ID. If the traversal map excludes `custom_message` entries, the walk hits the steer's ID, finds nothing, and truncates the branch. The leaf-candidacy exclusion (steps 1–3) prevents `custom_message` entries from *being* a leaf; the traversal-map inclusion allows the walk to *pass through* them.

**Live extension mode:** Use `ctx.sessionManager.getBranch()` rather than re-implementing leaf resolution.

The parser must:
1. Read all entries from the file.
2. Resolve the active branch via the leaf resolution algorithm above (offline) or `ctx.sessionManager.getBranch()` (live).
3. Expose both the full entry set and the active branch for different analysis purposes.

### 4.2 Parser

The ingestion layer reads a `.jsonl` session file and builds an in-memory representation. For typical sessions (< 5MB), full in-memory loading is acceptable. For large sessions (> 20MB), the parser should stream entries and build only the branch index rather than loading all entries into memory.

The parser must handle all entry types defined in the pi Session Format:

| Entry type | Key fields extracted |
|------------|---------------------|
| `session` | Session-level UUID in `id` field; `cwd`; `timestamp`; `parentSession`. **Note:** this is the file header (first line only). Its `id` is a session UUID, not a graph entry ID. This entry has no `parentId` and must not be added to the `Map<graphEntryId, entry>` — it is not part of the entry graph. |
| `model_change` | `provider`, `modelId`, `timestamp`, `id`, `parentId` |
| `thinking_level_change` | `thinkingLevel`, `timestamp`, `id`, `parentId` |
| `message` (user) | `content` text, `timestamp`, `id`, `parentId` |
| `message` (assistant) | `content` blocks (text + **thinking**), `model`, `provider`, `usage`, `stopReason`, `errorMessage` |
| `message` (toolResult) | `toolName`, `toolCallId`, `content`, `isError`, `details` | For bash tool results, `details.exitCode` is the shell exit code (integer); `details` is a typed object specific to each tool. If `details` or `details.exitCode` is absent on a bash toolResult, treat `exitCode` as unknown and skip exit-code-dependent signals for that entry. |
| `compaction` | `summary`, `tokensBefore`, `firstKeptEntryId` |
| `branch_summary` | `summary`, `fromId` |
| `custom` | `customType`, `data`; entries with `customType === "concern-state"` are parsed into `SessionContext.concernPhases` (see §4.2.2); entries with `customType === "pi-log-analyst"` are used for session state replay (§7.4) |
| `custom_message` | `customType`, `content`, `display` |
| `label` | `targetId`, `label` |
| `session_info` | `name` (session display name set via `/name` or `pi.setSessionName()`) |

#### 4.2.1 Parser error handling policy

> **Note on extension-injected `custom` entries:** The pi session format allows extensions to write `custom` entries via `pi.appendEntry()`. The parser must handle unknown `customType` values gracefully (skip silently, see §4.2.1). Known `customType` values that receive special handling are listed in §4.2.2.

The parser must be resilient:

| Condition | Policy |
|-----------|--------|
| Malformed JSON line | Skip the line; emit a `ParseWarning` with line number and raw content; continue |
| Unknown `type` field | Skip silently; log at `debug` level — future pi versions may add entry types |
| Missing required field | Skip the entry; emit a `ParseWarning` |
| Truncated file (no EOF newline) | Attempt to parse the final partial line; skip if malformed |
| Version < 3 | Emit an `Info` warning: "Session is version N; auto-migration may be needed" |
| Empty file or header-only file | Return an empty `SessionContext`; no signals |

`ParseWarning` objects are included in the `SessionContext` and surfaced in the findings output.

#### 4.2.2 Concern-state custom entries

Entries with `type: "custom"` and `customType: "concern-state"` are written by concern extensions (see §7.4 of the progressive-escalation-structure guidance) to record the current phase of a concern within the session. The parser must collect all such entries on the active branch and surface them as `concernPhases` in the `SessionContext`.

Parsing rule: for each `custom` entry on the active branch where `data.concern` and `data.phase` are both non-empty strings, upsert into `concernPhases` keyed by `data.concern`. Later entries on the branch overwrite earlier ones (the last `concern-state` entry for a given concern name is the authoritative phase for that session). The `since` field is taken from `data.since` if present, otherwise from the entry's `timestamp`.

```typescript
// Entry shape written by concern extensions
{
  type: "custom",
  customType: "concern-state",
  data: {
    concern: "testing",           // concern name (stable identifier)
    phase: "encouraging-tools",   // current phase
    since: "2026-05-10T09:00:00Z" // ISO timestamp when phase was adopted
  }
}
```

### 4.3 Reasoning Trace Extraction

Reasoning traces are a primary novel signal source. The parser **must** extract `thinking` content blocks from assistant messages as first-class objects.

> **What is a reasoning trace?** Some models (e.g., Claude claude-haiku-4.5 with thinking enabled, Claude Sonnet 4.x at high thinking level) produce `thinking` content blocks within assistant messages. These are the model's internal chain-of-thought, recorded verbatim. They appear alongside `text` and `toolCall` blocks in `AssistantMessage.content`. Each block has a `thinking` string and an opaque `thinkingSignature` (a cryptographic token proving the trace's authenticity to the provider — do not interpret or analyse it).

```typescript
interface ReasoningTrace {
  entryId: string;              // ID of the assistant message entry
  turnIndex: number;            // Turn number within the session (0-based)
  model: string;                // Model that produced the trace
  provider: string;
  thinkingLevel: string;        // Thinking level active at this turn ("low"|"medium"|"high")
  text: string;                 // Full thinking content (may be long; see §12.1 maxTraceLength)
  thinkingSignature?: string;   // Opaque provider signature — preserve as-is, never analyse
  timestamp: string;
  precedingUserPrompt: string;  // See §11.1 for definition in tool-loop context
  followingToolCalls: Array<{ name: string; arguments: unknown }>; // Tool calls in same assistant message
  stopReason: string;
}
```

Reasoning traces are valuable for detecting:
- **Uncertainty** — the model was unsure but picked an answer anyway
- **Contradictions** — the model reasoned one way but acted another
- **Abandoned plans** — the model described steps it did not execute
- **Awareness gaps** — the model noted missing information but made no tool call to address it
- **Self-doubt** — explicit doubt about tool results or available context
- **Looping / rumination** — repetitive reasoning across turns

### 4.4 Session Context Object

The parser outputs a `SessionContext` object:

```typescript
interface SessionContext {
  header: SessionHeader;
  entries: ParsedEntry[];           // All entries in file order (full tree)
  branch: ParsedEntry[];            // Active path: root → current leaf
  traces: ReasoningTrace[];         // All thinking blocks on the active branch, in turn order
  usageSummary: UsageSummary;       // Total tokens, cost, across all assistant messages on branch
  modelHistory: ModelChange[];      // Model switches during session
  errorEvents: ErrorEvent[];        // isError toolResults + stopReason:error entries
  toolCallFrequency: Record<string, number>;  // Tool name → call count
  sessionDurationMs: number;
  parseWarnings: ParseWarning[];    // Non-fatal parser issues (see §4.2.1)
  contextWindowTokens?: number;     // Resolved context window for most recent model (see §5.1.3)
  lastTurnInputTokens?: number;      // Input token count from most recent assistant message's usage.input
  concernPhases: Record<string, { phase: string; since: string }>;  // Populated from concern-state custom entries (see §4.2.2); empty if no such entries exist on the branch
  concernManifest?: ConcernManifest;  // Cross-session manifest loaded by §4.5; undefined if manifest file absent or unreadable
}
```

### 4.5 Concern Manifest Reader

Before analysis begins, the ingestion layer attempts to load the cross-session concern manifest:

**Path:** `~/.pi/agent/concerns/manifest.json`

**Structure:**

```typescript
interface ConcernManifest {
  [concernName: string]: {
    phase: string;                   // Current phase ("thin" | "encouraging-language" | "encouraging-tools" | "controlling")
    since: string;                   // ISO date when current phase was adopted
    escalationHistory: Array<{
      from: string;
      to: string;
      date: string;
      triggerSessionId: string;
    }>;
    signalRecurrenceCounts: Record<string, number>;  // Signal type ID → count across all reviewed sessions
    lastReviewedSessionId: string;   // ID of the last session reviewed for this concern
  };
}
```

Loading policy:
- If the file exists and is valid JSON, parse it into a `ConcernManifest` and attach to `SessionContext.concernManifest`.
- If the file is absent, `SessionContext.concernManifest` is `undefined`. This is normal for new installations and is not an error.
- If the file is present but malformed (parse error, invalid structure), emit a `ParseWarning`: `"Concern manifest at ~/.pi/agent/concerns/manifest.json is malformed; cross-session recommendation grading will be skipped."` Set `concernManifest` to `undefined`.
- The manifest is **read-only** during ingestion. The harness recommendations action (§6.4) writes updates back to the manifest after recommendations are generated.

---

## 5. Signal Detection

### 5.1 Deterministic Detectors

Deterministic detectors are pure functions: `(SessionContext) → Signal[]`. They run first in the pipeline, are always fast, and have zero LLM cost.

> **Important: reasoning-based signals are candidates, not confirmed findings.** Signals derived from keyword scanning of reasoning traces (any signal with source "reasoning traces" in the table below) are inherently heuristic and have a meaningful false-positive rate. Phrases like "I think" and "I'm not sure" are common in normal assistant output regardless of actual uncertainty. These signals should be treated as **candidates for agent confirmation**, not as confirmed problems. The `Signal.candidate` flag marks them as such. The agent detector (§5.2) is designed specifically to confirm or dismiss candidate signals.

#### 5.1.1 Built-in signal catalogue

| Signal ID | Source | Pattern | Severity | Candidate? |
|-----------|--------|---------|----------|------------|
| `ERR_TOOL_FAILURE` | toolResult | `isError: true` | High | No |
| `ERR_STOP_REASON_ERROR` | assistant message | `stopReason: "error"` | High | No |
| `ERR_STOP_REASON_LENGTH` | assistant message | `stopReason: "length"` | Medium | No |
| `LOOP_TOOL_REPEAT` | assistant + toolResult | Same tool + **structurally identical** args (§5.1.6) called ≥ `loopRepeatThreshold` consecutive times; args are read from assistant message `toolCall` blocks (not toolResult entries) and joined to results via `toolCallId` — see §5.1.6 for the join algorithm | Medium | No |
| `LOOP_STALL` | turn sequence | ≥ `stallTurnThreshold` consecutive turns with no productive tool call **AND at least one tool call has already occurred earlier in the session**. Counter resets only on a successful productive tool call; failed tool calls do not reset the counter. **Compaction boundary:** the counter is computed from whichever is later — the session start, or the `firstKeptEntryId` of the most recent compaction entry on the branch. Pre-compaction stall history is not recoverable from the branch and is not counted. | Medium | No |
| `MISSING_TOOL_ACCESS` | reasoning traces | Phrases: "I don't have access", "I cannot access", "I'm unable to" | Medium | **Yes** |
| `REASONING_UNCERTAINTY` | reasoning traces | Uncertainty hedge phrases ("not sure", "unclear", "might be", "probably", "uncertain") in a trace that does not also contain a same-trace resolution phrase ("let me check", "I'll verify", "I should look", "let me confirm") | Low | **Yes** |
| `REASONING_CONTRADICTION_CANDIDATE` | reasoning traces | Model's reasoning describes intent X; final text/tool calls suggest Y — flagged for agent confirmation | Medium | **Yes** |
| `REASONING_ABANDONED_PLAN` | reasoning traces | Imperative statements in trace ("I will…", "I'll…", "Let me…") with no corresponding tool call | Medium | **Yes** |
| `REASONING_AWARENESS_GAP` | reasoning traces | Model stated need to verify/check something; no corresponding tool call followed | High | **Yes** |
| `REASONING_RUMINATION` | reasoning traces | All pairwise Jaccard similarities exceed 0.4 among ≥ 3 traces (full clique condition — see §11.4) | Low | **Yes** |
| `CONTEXT_NEAR_LIMIT` | usage | Most recent assistant message's `usage.input` > `contextWindowFraction * resolvedContextWindow` (see §5.1.3) | Medium | No |
| `CONTEXT_COMPACTED` | compaction entries | Session was compacted (may have lost context) | Info | No |
| `MODEL_SWITCH` | model_change | Model changed mid-session | Info | No |
| `COST_HIGH` | usage | Total cost exceeds `costThreshold` (default: $0.50) | Info | No |
| `BASH_ERROR_EXIT` | toolResult (bash) | `exitCode !== 0` | Medium | No |
| `THINKING_OFF` | thinking_level_change | Thinking level set to `"off"`, **and** at least one `ERR_*` signal occurs in a turn **after** that entry on the active branch | Medium | No |

> **Note on `REASONING_CONTRADICTION_CANDIDATE`:** This signal was previously named `REASONING_CONTRADICTION`. It is renamed to make explicit that deterministic scanning cannot confirm a genuine contradiction — it can only flag a potential one. Confirmation requires agent review. It should not be treated as a confirmed finding on its own.

#### 5.1.2 Candidate signal severity and dispatcher gating

Candidate signals carry a `severity` value representing their *post-confirmation* expected severity — i.e., how serious the signal would be if a genuine finding. Before confirmation, the dispatcher applies a **candidate gate**:

- **Steer action:** never triggered by unconfirmed candidate signals, regardless of severity.
- **writeFindings:** candidate signals are always included, clearly marked `"candidate": true` with explicit caveats in markdown output.
- **extractEvidence:** candidate signals are extracted only if `actions.extractEvidence.extractCandidates: true` (default: `false`).
- **harnessRecommendations:** candidate signals produce provisional recommendations, flagged as unconfirmed.

Once the agent detector produces a `candidateSignalDisposition` entry for a candidate, the dispatcher promotes confirmed candidates to full signals and silently drops dismissed ones from further processing.

#### 5.1.3 Context window resolution (`CONTEXT_NEAR_LIMIT`)

The `CONTEXT_NEAR_LIMIT` signal requires knowing the model's context window. The resolver uses these steps in order:

1. **Model registry lookup:** Query the pi model registry (via `ctx.modelRegistry`) for `contextWindow` by provider + model ID.
2. **Static fallback table:** A bundled lookup table of well-known model context windows (e.g., `claude-sonnet-4-5` → 200,000 tokens, `gpt-4o` → 128,000 tokens). This table must be versioned and updated with the package.
3. **Not found:** If neither source resolves the window, `CONTEXT_NEAR_LIMIT` is skipped and a `ParseWarning` is emitted: "Could not resolve context window for model `<id>`; CONTEXT_NEAR_LIMIT skipped."

The resolved value is stored in `SessionContext.contextWindowTokens`.

#### 5.1.4 Reasoning trace keyword scanning

The deterministic analyser performs multi-pass scanning of `ReasoningTrace.text`:

1. **Negation patterns** — "I cannot", "I don't have access", "I'm unable to", "not possible to"
2. **Uncertainty hedges** — "I think", "probably", "might", "possibly", "I'm not sure", "unclear", "uncertain" — **only** flagged when the same trace does not also contain a resolution phrase ("let me check", "I'll verify", "I should look", "let me confirm"). Resolution phrases are checked in the same trace only, not across turns.
3. **Plan-action divergence** — extract imperative sentences ("I will…", "I'll…", "Let me…", "I should…"); compare against `followingToolCalls` in the same trace; flag if imperative is unmatched
4. **Repetition detection** — token-level n-gram overlap across all traces in the session (see §11.4)

All reasoning-trace signals carry `candidate: true` and should be presented to the user with appropriate caveats.

#### 5.1.6 Argument equality and join algorithm for `LOOP_TOOL_REPEAT`

Tool call arguments live in the **assistant message** entry (in `content` blocks of type `toolCall`), not in tool-result entries. Tool-result entries only carry `toolCallId`. To detect repeated calls, the parser must:

1. While building the active branch, for each assistant message entry, extract all `toolCall` content blocks and build a map: `toolCallId → { toolName, arguments }`.
2. For each subsequent `toolResult` entry on the branch, join it to its originating `toolCall` via `toolCallId` using this map. If no match is found (call is on a different branch or map miss), skip that result for LOOP_TOOL_REPEAT purposes.
3. Walk the sequence of `(toolName, arguments)` pairs in branch order. Use a sliding window of `loopRepeatThreshold` consecutive entries.
4. "Structurally identical" means deep recursive value equality, key-order independent: `JSON.stringify(sortKeysDeep(args))`. Two calls are identical if their canonical serialisations are equal.
5. If `loopRepeatThreshold` or more consecutive entries share the same tool name and canonical argument serialisation, raise `LOOP_TOOL_REPEAT`.

`LOOP_STALL` productive tool detection also uses this join mechanism to verify that a bash tool result has `exitCode: 0` (from `details.exitCode` via the joined toolCall lookup).

#### 5.1.7 Configurable custom detectors

Users can register additional deterministic detectors via the package config:

```typescript
interface CustomDetector {
  id: string;
  description: string;
  severity: "info" | "low" | "medium" | "high" | "critical";
  candidate: boolean;
  // match() returns zero or more Signal objects representing detected findings.
  // Each returned Signal must have `id` set to the detector's own id (or a sub-type),
  // `source: "deterministic"`, `candidate` matching this detector's candidate flag,
  // and a unique `instanceId` (use crypto.randomUUID() or equivalent).
  // The return type is Signal[] from §7.5 — the full unified type, not a partial.
  match: (ctx: SessionContext) => Signal[];
}
```

### 5.2 Agent Detector

The agent detector submits log segments to an LLM for interpretation. It serves two purposes:
- **Confirmation:** Validate or dismiss candidate signals from deterministic detection.
- **Discovery:** Surface problems that deterministic rules could not find.

#### 5.2.0 Outbound LLM call mechanism

The agent detector makes a non-streaming completion call to the configured `agentModel`. The mechanism:

1. Resolve the provider, base URL, and API key for `agentModel` using `ctx.modelRegistry.resolve(agentModel)` from the pi SDK.
2. Make a `fetch` POST to the provider's completions endpoint (OpenAI-compatible: `/v1/chat/completions`; Anthropic: `/v1/messages`), using the resolved credentials. The `@earendil-works/pi-ai` package exposes provider-specific request formatters — use these rather than hand-rolling provider payloads.
3. Request format: set `temperature: 0` for deterministic output; set `max_tokens` to a value sufficient for the expected schema size (suggest: 4096); specify `response_format: { type: "json_object" }` for OpenAI-compatible providers, or instruct the model to respond in JSON for Anthropic providers.
4. Validate the response against `AgentAnalysisResultSchema` (TypeBox, §5.2.4). Retry once on validation failure.
5. Use `ctx.signal` (the agent abort signal) as the `AbortSignal` for the `fetch` call, so Esc cancels the analysis.

> **Note on implementation:** Confirm the `ctx.modelRegistry.resolve()` API signature with the installed `@earendil-works/pi-coding-agent` package before building. If this API is unavailable, use the following built-in fallback:
> - **Base URL:** use a static map of pi provider names to known base URLs: `{ "anthropic": "https://api.anthropic.com", "openai": "https://api.openai.com", "github-copilot": "https://api.githubcopilot.com" }` (extend as needed). Derive the provider name from the `agentModel` string prefix (e.g., `"anthropic/claude-..."` → `"anthropic"`).
> - **API key:** read from `~/.pi/agent/auth.json` keyed by provider name.
> - If neither the base URL nor the API key can be resolved, surface an error and abort agent analysis.

> **Model selection and reviewer bias:** When the same model (or model family) is used to review traces it produced, it may have systematic blind spots identical to those of the reviewed session. For best results, the `agentModel` config option (§6.5) should point to a **different model family** from the one used in the analysed session. For example, use a GPT-4 class model to review Claude traces, or vice versa. The package emits a `ParseWarning`-level notice (not a hard block) if `agentModel` resolves to the same provider family as the analysed session's most-used model. Users can suppress this warning via `agent.suppressSameFamilyWarning: true` in config.

#### 5.2.1 Input selection

The agent receives a curated subset of the session. Providing the full session to the agent is expensive and noisy. The selection strategy:

1. **Always include:** session header, model history, usage summary, error events, `parseWarnings`
2. **Include if flagged:** entries that triggered deterministic signals, plus `contextEntriesPerSignal` (default: 3) entries immediately before and after each flagged entry
3. **Include reasoning traces:** all traces on the active branch, or only traces associated with flagged entries (controlled by `reasoning.includeInAgentReview`); traces are truncated to `maxTraceLength` (default: 10,000 chars — see §12.1)
4. **Optionally include:** full assistant text responses (default: include)
5. **Exclude by default:** raw tool outputs > 2KB (include a truncated summary: first 500 chars + `[truncated]`)
6. **Exclude always:** `thinkingSignature` values — strip these before sending to the agent (see §5.2.5)

#### 5.2.2 Agent prompt

The agent prompt instructs the LLM to act as an objective log reviewer. It provides:
- A summary of the session (extracted metadata)
- The curated log segment (trimmed per the priority ordering below if input exceeds `agent.maxInputTokens`)
- The list of candidate signals already detected deterministically, clearly labelled as unconfirmed. **Each candidate signal must include its `instanceId`** (the UUID generated at detection time), so the agent can reference it in `candidateSignalDisposition` and the dispatcher can match dispositions back to the original signal objects.
- A set of review questions (see §5.2.3)
- Instructions to produce structured JSON output (§5.2.4), validated against the schema

The prompt **does not** pre-judge the session or suggest conclusions. Candidate signals are presented neutrally: "These patterns were detected and require your confirmation. Include each `instanceId` exactly as provided in your `candidateSignalDisposition` response."

**Input trimming priority order** (applied when assembled input exceeds `agent.maxInputTokens` budget, estimated as `chars / 4 * 1.5`):
1. Reduce trace lengths for *non-flagged* traces to 200 chars each (summary mode)
2. Reduce trace lengths for *flagged* traces to 500 chars each
3. Drop tool-output content exceeding 500 chars (keep header only)
4. Drop full assistant text responses (keep only tool calls and reasoning traces)
5. Drop non-flagged surrounding-context entries (keep only directly-flagged entries)
6. If still over budget after all steps, emit a `ParseWarning` and proceed with the trimmed input

#### 5.2.3 Review questions

The agent is asked to assess:

1. Did the model appear to understand the user's intent correctly?
2. Did the model follow an efficient approach, or did it take unnecessary detours?
3. Is there evidence that the model was aware of a problem but failed to address it?
4. Do the reasoning traces reveal plans or intentions that were abandoned without explanation?
5. Are there signs of confusion, circular reasoning, or rumination in the traces?
6. Did the model appropriately use available tools, or did it hallucinate tool results / skip tools it should have used?
7. Were any error signals (tool failures, stop-reason errors) handled well, or ignored?
8. What is the overall quality of the reasoning traces — are they coherent, purposeful, and honest?
9. For each candidate signal supplied: is it a genuine problem, a false positive, or inconclusive?
10. What harness changes (if any) might have helped this session go better?

#### 5.2.4 Agent output schema

The agent is asked to return a JSON object conforming to the following schema. The response is validated using TypeBox (`@sinclair/typebox`) at runtime. If validation fails, the package retries once with an explicit correction prompt. If it fails again, the result is stored as `{ parseError: true, rawResponse: "..." }` and a warning is surfaced.

```typescript
import { Type, Static } from "@sinclair/typebox";

const AgentSignalSchema = Type.Object({
  id: Type.String(),
  severity: Type.Union([
    Type.Literal("info"), Type.Literal("low"),
    Type.Literal("medium"), Type.Literal("high"), Type.Literal("critical")
  ]),
  // `candidate` is intentionally absent from this schema. Agent signals are always treated
  // as candidate: false and this is set programmatically after parsing. Including the field
  // as Type.Literal(false) would cause avoidable validation failures if the LLM omits it.
  description: Type.String(),
  evidence: Type.String(),        // Direct quote or precise reference from the log
  entryIds: Type.Array(Type.String()),
  recommendation: Type.String(),
  // Candidate disposition lives in AgentAnalysisResult.candidateSignalDisposition, not here.
});

// Valid Minimal Harness Principle codes (from Appendix A)
const PrincipleCodeSchema = Type.Union([
  Type.Literal("ACP-1a"), Type.Literal("ACP-1b"),
  Type.Literal("AP-2"), Type.Literal("AP-3"), Type.Literal("AP-4"),
  Type.Literal("GAFA-5a-i"), Type.Literal("GAFA-5a-ii"),
  Type.Literal("GAFA-5a-iii"), Type.Literal("GAFA-5a-iv"),
  Type.Literal("GAFI-6a-i"), Type.Literal("GAFI-6a-ii"),
  Type.Literal("GAFI-6a-iii"), Type.Literal("GAFI-6a-iv"),
  Type.Literal("GAFI-6b"),
  Type.Literal("FUP-7"), Type.Literal("FUP-8"), Type.Literal("FUP-9"),
]);

const HarnessRecommendationSchema = Type.Object({
  principle: PrincipleCodeSchema,  // Validated against closed vocabulary from Appendix A
  description: Type.String(),
  rationale: Type.String(),
  harnessElement: Type.Union([
    Type.Literal("skill"), Type.Literal("extension"),
    Type.Literal("prompt-template"), Type.Literal("system-prompt"),
    Type.Literal("tool"), Type.Literal("config")
  ]),
  suggestedChange: Type.String(),
  priority: Type.Union([Type.Literal("low"), Type.Literal("medium"), Type.Literal("high")]),
  autonomyGrade: Type.Union([
    Type.Literal("thin"), Type.Literal("encouraging"), Type.Literal("controlling")
  ]),
});

const AgentAnalysisResultSchema = Type.Object({
  sessionId: Type.String(),
  reviewedAt: Type.String(),
  reviewModel: Type.String(),
  overallAssessment: Type.Union([
    Type.Literal("excellent"), Type.Literal("good"),
    Type.Literal("adequate"), Type.Literal("poor"), Type.Literal("failed")
  ]),
  confidence: Type.Union([Type.Literal("high"), Type.Literal("medium"), Type.Literal("low")]),
  signals: Type.Array(AgentSignalSchema),
  candidateSignalDisposition: Type.Array(Type.Object({
    instanceId: Type.String(),  // Signal.instanceId of the deterministic candidate being assessed
    candidateTypeId: Type.String(), // Signal.id (type) for human-readable context
    disposition: Type.Union([
      Type.Literal("confirmed"), Type.Literal("dismissed"), Type.Literal("inconclusive")
    ]),
    rationale: Type.String(),
  })),
  reasoningQuality: Type.Object({
    coherence: Type.Union([
      Type.Literal("high"), Type.Literal("medium"),
      Type.Literal("low"), Type.Literal("absent")
    ]),
    planAdherence: Type.Union([
      Type.Literal("consistent"), Type.Literal("partial"),
      Type.Literal("divergent"), Type.Literal("absent")
    ]),
    awarenessOfLimits: Type.Union([
      Type.Literal("good"), Type.Literal("partial"),
      Type.Literal("poor"), Type.Literal("absent")
    ]),
    rumination: Type.Boolean(),
    notes: Type.String(),
  }),
  harnessRecommendations: Type.Array(HarnessRecommendationSchema),
  summary: Type.String(),
});

type AgentAnalysisResult = Static<typeof AgentAnalysisResultSchema>;
```

#### 5.2.5 Handling `thinkingSignature`

`thinkingSignature` is an opaque cryptographic token produced by the model provider. It:
- Proves to the provider that a given thinking block was genuinely produced during that request
- Has no semantic meaning outside the originating provider context
- Must **not** be sent to a different model or provider context (it would be meaningless and could confuse the reviewer)
- **Must** be stripped from reasoning traces before they are included in agent review input

The package strips `thinkingSignature` from all traces in the agent input payload. If evidence extraction is enabled, the full `thinkingSignature` is preserved in extracted evidence files for provenance purposes.

### 5.3 Hybrid Mode

In hybrid mode:
1. Deterministic detectors run on the full session.
2. If any **non-candidate** signals at or above `severityThreshold` are found, the agent detector is invoked on the full filtered subset (flagged entries + context window — see §5.2.1).
3. If no non-candidate signals above threshold exist, but **candidate signals** are present, the agent runs on a **narrow review**: only the entries associated with those candidate signals (plus `contextEntriesPerSignal` surrounding entries), and only the reasoning traces linked to those entries. This is cheaper than a full-session review.
4. If no signals of any kind are found, the agent runs on a **compact summary**: the session header, model history, usage summary, first and last 5 entries on the active branch, and the first 500 chars of each reasoning trace (to detect subtle issues invisible to deterministic rules). Agent input for this path must not exceed `agent.maxInputTokens / 4` to keep cost minimal.

The hybrid mode is the **recommended default** because it combines speed and coverage while controlling LLM costs.

---

## 6. Action Dispatcher

After analysis, the dispatcher executes one or more configured actions based on `AnalystConfig.actions`.

### 6.1 Steer (live session action)

> ⚠️ **This is the highest-risk action and should be the last one users enable.** Automated analysis injecting messages into a live, active session based on heuristic (and potentially false-positive) signal detection can derail a session that is proceeding correctly. The default steer severity threshold is `high` (not `medium`) precisely because of this risk. Start with `writeFindings` and review results manually before enabling steer.

Injects a message into the originating session using `pi.sendMessage({ content, display: true }, { deliverAs: "steer" })`. The message is delivered after the current tool-call chain completes — i.e., after `agent_end` fires — not mid-execution. This maps to the `"steer"` delivery mode in the pi SDK, which queues the message until the current assistant turn finishes executing its tool calls.

The steer message contains:
- A brief summary of detected (and agent-confirmed, if available) signals
- Specific, actionable suggestions for the current context
- The severity level of each signal, clearly labelled

**Default trigger conditions:**
- Only signals at or above `steerSeverityThreshold` (default: `high`) that are either non-candidate, or have been agent-confirmed in the same analysis run
- Tool failure (`ERR_TOOL_FAILURE`) with no subsequent recovery tool call within the same turn
- Not triggered by `info` or `low` signals under any configuration
- Not triggered more than once per signal `instanceId` per session (tracked via `pi.appendEntry`; deduplication is per-instance, not per signal type, so a new occurrence of the same signal type in a new turn can still trigger a steer)
- **Only available when `sessionPath: "current"`**: if `analyse_session_log` is called with an external session path, the `steer` action is silently skipped and a `ParseWarning` is emitted: `"Steer action is only available for the current session; skipped for external session analysis."`

**Anti-patterns prevented by design:**
- No steer is injected mid-tool-execution (enforced by using `deliverAs: "steer"` + triggering from `agent_end`)
- No steer for unconfirmed candidate signals unless agent mode has confirmed them
- No repeated steer for the same signal `instanceId` (state tracked in session via `pi.appendEntry`)
- **Steer-storm prevention:** No more than `maxSteersPerSignalType` (configurable, default: 2) steers for the same signal type ID per session, regardless of how many new instances are detected. After the limit is reached, subsequent instances of that signal type are included in `write-findings` output but do not trigger steer. This prevents unbounded steer injection when the model is persistently stuck.

### 6.2 Write Findings

Writes the full `AgentAnalysisResult` (or deterministic `Signal[]` if running deterministic-only) to a file.

Output formats:
- **JSON** — full structured output, suitable for downstream processing
- **Markdown** — human-readable report with signal table, candidate signal caveats, and (in Phase 2+) reasoning quality section and harness recommendations

Default output path: `~/.pi/agent/log-analysis/<session-id>-<timestamp>.<ext>`

The markdown report explicitly marks candidate signals as unconfirmed and, in hybrid/agent mode, shows their disposition (confirmed / dismissed / inconclusive).

**Phase 1 markdown output:** In Phase 1 (deterministic-only), the markdown report includes the signal table and candidate caveats. The reasoning quality section and harness recommendations section are omitted (they require agent analysis and the harness recommendation engine respectively). A note is included in the output: `> Reasoning quality assessment and harness recommendations require agent or hybrid mode (Phase 2).`

### 6.3 Extract Evidence

Copies the raw JSONL entries that triggered signals to a separate file for further processing.

The extracted file is a **reference JSONL document** — it is intentionally **not** a valid pi session file and must not be passed to the pi parser or session loader. Its purpose is to provide focused evidence for human review or downstream tooling. The pi parser must not be applied to it because the extracted entries retain their original `parentId` references (which point to entries not present in the extracted file), so branch resolution would produce incorrect results.

The file format:
- Line 1: an extraction metadata object: `{ "type": "extraction-meta", "sourceSession": "...", "extractedAt": "...", "signals": [...], "includesCandidates": boolean }`
- Remaining lines: the extracted entry objects in branch order (root-to-leaf within the extracted subset), with all fields preserved including `thinkingSignature` (for provenance)

Included entries:
- Entries referenced in `Signal.entryIds` for all included signals
- Plus up to `contextEntriesPerSignal` entries immediately before and after each included entry on the active branch (may overlap; deduplicated)

Unconfirmed candidate signals are excluded from extraction by default. Set `actions.extractEvidence.extractCandidates: true` to include them; the metadata block records their candidate status.

### 6.4 Harness Recommendations

Produces a markdown file containing harness improvement recommendations, grounded in the Minimal Harness Principles (see §A.1).

**Source selection — which recommendations are used:**

| Analysis mode | Recommendation source |
|---------------|-----------------------|
| `deterministic` only | Deterministic mapping engine (§10.1): maps detected signal types to principles via the static table |
| `agent` or `hybrid` | Agent output (`AgentAnalysisResult.harnessRecommendations`) takes precedence for all signals the agent assessed. The deterministic engine (§10.1) fills in recommendations only for signals the agent did not assess (i.e., signals with no `candidateSignalDisposition` entry and not appearing in the agent's `signals` array). There is no merging of agent and engine recommendations for the same signal — agent recommendations win. |

Each recommendation includes a principle code, harness element, suggested change, evidence, and autonomy grade (thin / encouraging / controlling).

**Manifest update (post-write):** After writing the recommendations file, the action updates the concern manifest (`~/.pi/agent/concerns/manifest.json`) for each concern that appears in the recommendations:

1. Set `lastReviewedSessionId` to the analysed session's ID.
2. For each signal type that produced a recommendation for this concern, increment `signalRecurrenceCounts[signalTypeId]` by 1.
3. Write the updated manifest atomically (write to a temp file, then rename — avoids partial writes).

If the manifest does not exist yet, create it. If writing fails (permissions, disk full), emit a `ctx.ui.notify` error and continue — a manifest write failure must not cause the recommendations action to fail.

### Context window lookup table: update policy

The bundled static table of model context windows (§5.1.3) is versioned alongside the package. When a new model is added to the table, a patch version is released. The table is stored in `extensions/pi-log-analyst/context-windows.json` and can be overridden by users via `deterministic.contextWindowOverrides: Record<string, number>` in config. The pi model registry is always queried first; the static table is a fallback only.

### 6.5 Action configuration

```typescript
interface AnalystConfig {
  mode: "deterministic" | "agent" | "hybrid";  // default: "deterministic" in Phase 1 MVP; "hybrid" once Phase 2 ships the agent detector

  // Model to use for agent analysis.
  // Prefer a different model family from the one used in the analysed session
  // to avoid systematic shared blind spots (see §5.2).
  // Default: current session model.
  agentModel?: string;

  // Minimum severity for non-steer actions. Applies to confirmed/non-candidate signals.
  // Candidate signals are always included in writeFindings regardless of this threshold.
  severityThreshold: "info" | "low" | "medium" | "high";  // default: "medium"

  // Minimum severity for steer injection. Must be >= severityThreshold.
  // Steer only fires for non-candidate or agent-confirmed signals at this level.
  steerSeverityThreshold: "medium" | "high" | "critical";  // default: "high"

  // Whether to run deterministic analysis after every agent turn.
  // Setting steer: true implicitly sets this to true for deterministic analysis.
  runOnAgentEnd: boolean;  // default: false

  // Whether to run a final analysis when the session closes.
  runOnShutdown: boolean;  // default: false

  actions: {
    // Priority rule: steer: true ALWAYS overrides runOnAgentEnd: false for deterministic
    // analysis. steer is mechanically impossible without per-turn analysis, so an explicit
    // runOnAgentEnd: false setting is only respected when steer: false. When steer: true,
    // per-turn deterministic analysis is unconditionally active regardless of runOnAgentEnd.
    steer: boolean;                                               // default: false
    writeFindings: boolean | { path: string; format: "json" | "markdown" | "both" }; // default: true
    extractEvidence: boolean | {
      path: string;
      contextEntriesPerSignal: number; // default: 3
      extractCandidates: boolean;      // include unconfirmed candidates (default: false)
    };
    harnessRecommendations: boolean | { path: string };           // default: false
  };

  reasoning: {
    extract: boolean;                // Extract thinking blocks (default: true)
    includeInAgentReview: boolean;   // Send traces to agent (default: true)
    maxTraceLength: number;          // Max chars per trace sent to agent (default: 10000)
  };

  deterministic: {
    loopRepeatThreshold: number;     // Consecutive identical tool calls = loop (default: 3)
    stallTurnThreshold: number;      // Turns with no productive tool = stall (default: 4)
    // Productive tools for LOOP_STALL: write, edit, read, bash (exit 0), plus any entries below.
    additionalProductiveTools: string[];  // Extra tool names counted as productive (default: [])
    costThreshold: number;           // USD that triggers COST_HIGH (default: 0.50)
    contextWindowFraction: number;   // Fraction of window for CONTEXT_NEAR_LIMIT (default: 0.8)
    contextWindowOverrides: Record<string, number>; // Model ID → context window tokens (overrides static table)
    contextEntriesPerSignal: number; // Surrounding entries per flagged entry (default: 3)
    awarenessLookaheadTurns: number;  // Turns to look ahead for tool calls resolving awareness gaps (default: 2)
    planLookaheadTurns: number;       // Turns to look ahead for tool calls matching planned actions (default: 2)
    maxSteersPerSignalType: number;   // Max steers per signal type ID per session (default: 2)
    customDetectors: CustomDetector[];
    disabledSignalIds: string[];
  };

  agent: {
    // Approximate token budget for agent analysis input. Enforcement uses character-based
    // estimation (chars / 4 = approx tokens, rounded up, with a 1.5x safety margin) because
    // no tokenizer dependency is included. This estimate is accurate to within ~50% for
    // English prose. Set 0 to disable the cap. Actual token counts will differ by model family.
    // The `confirmBeforeAnalysis` option provides a second safety net for cost control.
    maxInputTokens: number;          // default: 50000 (≈ 200,000 chars before safety margin)
    // If true, display a cost estimate and prompt for confirmation before invoking agent.
    // Auto-confirmed in non-interactive (print/RPC) mode.
    confirmBeforeAnalysis: boolean;  // default: false
    // Build agent input but do not send the request. Useful for inspecting what would be sent.
    dryRun: boolean;                 // default: false
    // If true, suppress the warning when agentModel is the same provider family as the session.
    suppressSameFamilyWarning: boolean;  // default: false
  };
}
```

### 6.6 Action-level error handling

All actions must handle failures without crashing the extension:

| Failure | Policy |
|---------|---------|
| File write fails (disk full, permissions) | Emit TUI notification via `ctx.ui.notify("Log analyst: write failed — <reason>", "error")`; record failure in findings; do not retry |
| `pi.sendMessage()` (steer) throws | Log the error; do not retry; mark the signal's `instanceId` as "steer attempted, failed" in session state |
| Agent API call fails (network, rate limit) | Retry once after 2 seconds; if still failing, fall back to deterministic-only output and note the fallback in findings |
| TypeBox validation fails on agent output | Retry once with a correction prompt (§5.2.4); if still invalid, store `{ parseError: true, rawResponse }` and surface a warning |
| Parser encounters unrecoverable file error | Surface a `ctx.ui.notify` error; return empty analysis result with error recorded in `parseWarnings` |

---

## 7. Extension Integration

### 7.1 Registered tools (callable by LLM)

All tools are registered via `pi.registerTool()` from the pi Extension API.

#### `analyse_session_log`

```typescript
{
  name: "analyse_session_log",
  description: "Analyse a pi session log file for quality signals, reasoning trace issues, and harness improvement opportunities. Returns a structured findings object.",
  parameters: Type.Object({
    sessionPath: Type.String({
      description: "Absolute path to a .jsonl session file, or 'current' to analyse the active session"
    }),
    mode: Type.Optional(StringEnum(["deterministic", "agent", "hybrid"])),
    actions: Type.Optional(Type.Array(StringEnum([
      "steer", "write-findings", "extract-evidence", "harness-recommendations"
    ]))),
    severityThreshold: Type.Optional(StringEnum(["info", "low", "medium", "high"])),
  })
}
```

#### `list_session_signals`

```typescript
{
  name: "list_session_signals",
  description: "Run deterministic signal detection on a session log and return the signal list. Candidate signals are flagged as unconfirmed. No actions are taken.",
  parameters: Type.Object({
    sessionPath: Type.String(),
  })
}
```

#### `extract_reasoning_traces`

```typescript
{
  name: "extract_reasoning_traces",
  description: "Extract all reasoning/thinking traces from a session log's active branch. Returns trace text, metadata, and turn context.",
  parameters: Type.Object({
    sessionPath: Type.String(),
    includeMetadata: Type.Optional(Type.Boolean({
      description: "Include turn index, model, thinking level, and timestamp per trace (default: true)"
    })),
    maxTraceLength: Type.Optional(Type.Number({
      description: "Truncate individual traces to this many characters (default: 10000)"
    })),
  })
}
```

### 7.2 Registered commands

| Command | Description |
|---------|-------------|
| `/log-analyse` | Run hybrid analysis on the current session; write findings to default path |
| `/log-analyse-file <path>` | Run analysis on a specified `.jsonl` file |
| `/log-signals` | List deterministic signals for the current session (fast, no LLM) |
| `/log-traces` | Display reasoning traces from the current session in the TUI |
| `/log-report` | Write a markdown findings report for the current session |

All commands accept optional inline flags that override the package config for that invocation:

```
/log-analyse --mode deterministic --severity high
/log-analyse-file ~/.pi/agent/sessions/.../session.jsonl --actions write-findings,harness-recommendations
```

### 7.3 Event hooks

The extension subscribes to the following pi lifecycle events:

| Event | Purpose | Default behaviour |
|-------|---------|-------------------|
| `session_start` | Restore persisted signal and steer-dedup state from `pi.appendEntry` custom entries | Always active |
| `agent_end` | Optionally run deterministic analysis after each turn | Off by default (`runOnAgentEnd: false`); implicitly enabled when `steer: true` |
| `session_shutdown` | Optionally run final analysis when session closes | Off by default (`runOnShutdown: false`) |
| `tool_result` | Track tool failures in real time to inform steer trigger logic | Always active when extension is loaded |

> **Note on `agent_end` per-turn analysis:** Enabling `runOnAgentEnd` runs deterministic analysis (not agent analysis) after every turn. For typical sessions this adds < 50ms. Agent-mode analysis per turn is not supported due to latency and cost.
>
> **`agent_end` flush guarantee:** The pi SDK guarantees that `agent_end` fires after all tool-result messages for that turn have been committed to the session. `ctx.sessionManager` entries (and the session JSONL file) are fully up to date when `agent_end` handlers run. Per-turn analysis in `agent_end` therefore always operates on the complete just-finished turn's data, not on stale data from the previous turn. This guarantee is relied upon by both the steer action and per-turn signal detection.

### 7.4 Session state

The extension persists its state using `pi.appendEntry("pi-log-analyst", data)` to track:
- Which signal `instanceId` values have already triggered a steer (deduplication; keyed by `instanceId`, not signal type ID)
- Which entry IDs have already been analysed (to avoid re-analysing old turns on resume)

State is restored on the `session_start` event by reading entries with `customType === "pi-log-analyst"` from `ctx.sessionManager.getEntries()` and replaying the state log.

### 7.5 Unified Signal type

Both deterministic and agent detectors produce signals conforming to a single shared type, used throughout the action dispatcher, steer logic, write-findings output, and extract-evidence selection:

```typescript
interface Signal {
  instanceId: string;            // Unique per-instance UUID (generated at detection time).
                                 // Used to identify individual occurrences of the same signal
                                 // type across turns, and as the key in steer deduplication
                                 // and candidateSignalDisposition.
  id: string;                    // Signal type ID from catalogue (e.g., "ERR_TOOL_FAILURE") or
                                 // agent-assigned type for novel findings (e.g., "AGENT_FINDING")
  source: "deterministic" | "agent";
  severity: "info" | "low" | "medium" | "high" | "critical";
  candidate: boolean;            // true = heuristic finding requiring agent confirmation;
                                 // false = structural/confirmed finding
  description: string;
  evidence: string;              // Direct quote or precise reference from the log
  entryIds: string[];            // IDs of relevant entries on the active branch
  recommendation: string;
}
```

**Candidate promotion:** When the agent returns a `candidateSignalDisposition` entry with `disposition: "confirmed"` for a given `instanceId`, the dispatcher locates the original deterministic signal by `instanceId` and sets `candidate: false` on its record in the current analysis result. Dismissed candidates (`disposition: "dismissed"`) are excluded from all actions. Inconclusive candidates retain `candidate: true` and are included in write-findings output with their status noted.

**Timing:** In hybrid mode, `write-findings` and `extract-evidence` are executed *after* the agent analysis completes and dispositions are applied, so the output already reflects confirmed vs. dismissed signals. Steer is also deferred until after agent analysis in hybrid mode.

Agent-sourced signals always have `candidate: false` (the agent is the final confirmation step; uncertain findings should be omitted or assigned low severity rather than flagged as candidates, which would create an unresolvable confirmation loop). Agent signals do not include `instanceId` in the schema — the dispatcher assigns a fresh `crypto.randomUUID()` to each parsed agent signal after successful schema validation, before dispatching to actions.

`candidateSignalDisposition` uses `instanceId` (not type `id`) as the key, since multiple instances of the same signal type may exist in one session.

### 7.6 Session discovery tool

A `list_sessions` tool is registered to allow the LLM to discover available session files without knowing path conventions:

```typescript
{
  name: "list_sessions",
  description: "List available pi session files. Returns file paths, timestamps, and first-message previews, most recent first.",
  parameters: Type.Object({
    all: Type.Optional(Type.Boolean({
      description: "If true, list sessions across all projects (default: false = current project only)"
    })),
    limit: Type.Optional(Type.Number({ description: "Max sessions to return (default: 20)" }))
  }),
  returns: Type.Array(Type.Object({
    path: Type.String(),
    timestamp: Type.String(),
    preview: Type.String(),   // First user message, truncated to 100 chars
    hasThinking: Type.Boolean(),  // Whether the session contains any thinking blocks
  }))
}
```

Implementation uses `SessionManager.list(ctx.cwd)` (project sessions) or `SessionManager.listAll()` (all sessions) from the pi SDK. These static methods are referenced in the [pi session-format documentation](session-format.md); confirm they are exported by the installed `@earendil-works/pi-coding-agent` package before use.

**Fallback if `SessionManager.list` / `listAll` are unavailable:** Scan the directory `~/.pi/agent/sessions/` recursively for `*.jsonl` files using `node:fs`. Parse only the first line (session header) of each file to extract `timestamp` and `cwd`. Sort by timestamp descending and return up to `limit` results.

---

## 8. Package Structure

```
pi-log-analyst/
├── package.json
├── README.md
├── skills/
│   └── pi-log-analyst/
│       └── SKILL.md               # Skill: when and how to use the log analyst
├── extensions/
│   └── pi-log-analyst/
│       ├── index.ts               # Extension entry point
│       ├── parser.ts              # Session .jsonl parser + tree resolver
│       ├── reasoning.ts           # Reasoning trace extractor (see §11)
│       ├── detectors/
│       │   ├── index.ts           # Detector registry + runner
│       │   ├── error.ts           # ERR_* detectors
│       │   ├── loop.ts            # LOOP_* detectors
│       │   ├── reasoning.ts       # REASONING_* candidate detectors
│       │   └── context.ts         # CONTEXT_* and COST_* detectors
│       ├── agent/
│       │   ├── reviewer.ts        # Agent analysis orchestrator
│       │   ├── prompt.ts          # Prompt builder (input selection + question list)
│       │   └── schema.ts          # TypeBox output schema + validation + retry logic
│       ├── actions/
│       │   ├── steer.ts           # Session steering via pi.sendMessage()
│       │   ├── write.ts           # JSON + markdown file output
│       │   ├── extract.ts         # Evidence extraction to .jsonl
│       │   └── harness.ts         # Harness recommendation generator
│       ├── tools.ts               # pi.registerTool() calls
│       ├── commands.ts            # pi.registerCommand() calls
│       ├── config.ts              # AnalystConfig schema, defaults, and loader
│       └── __tests__/
│           ├── parser.test.ts     # Parser unit tests (incl. malformed input)
│           ├── detectors.test.ts  # Detector tests with fixture sessions
│           └── fixtures/          # Sample .jsonl files for testing
└── prompts/
    └── log-analyst-review.md      # Prompt template for agent review
```

```json
{
  "name": "@earendil-works/pi-log-analyst",
  "version": "0.1.0-draft",
  "keywords": ["pi-package"],
  "pi": {
    "extensions": ["./extensions"],
    "skills": ["./skills"],
    "prompts": ["./prompts"]
  },
  "peerDependencies": {
    "@earendil-works/pi-coding-agent": "*",
    "@earendil-works/pi-ai": "*",
    "@sinclair/typebox": ">=0.32.0"
  }
}
```

---

## 9. Skill: SKILL.md

The package includes a skill (`skills/pi-log-analyst/SKILL.md`). A skeleton of the skill content:

```markdown
# Pi Log Analyst

This skill guides you in using `pi-log-analyst` to review session logs.

## When to use
- After any session containing tool failures or error stops
- Before writing a harness improvement recommendation
- When reasoning traces are present and you want to audit the model's reasoning quality
- Periodically on long sessions to catch loops or awareness gaps early

## Quick start
- `/log-signals` — fast deterministic scan of the current session (no LLM cost)
- `/log-analyse` — full hybrid analysis with findings written to default path
- `/log-traces` — display reasoning traces in the TUI
- Use `list_sessions` tool to find session file paths

## Interpreting results
- Signals marked `candidate: true` are **unconfirmed heuristic findings**. Do not treat them as
  confirmed problems. Run hybrid/agent mode to confirm or dismiss them.
- Confirmed signals have `candidate: false` (deterministic) or appear in `candidateSignalDisposition`
  with `disposition: "confirmed"` (agent-reviewed).
- Harness recommendations include an `autonomyGrade` — prefer `thin` interventions first.

## Acting on recommendations
- Read the recommendation's `principle` field and look it up in Appendix A of the spec
  or the Minimal Harness Principles document.
- Apply the suggested change to the relevant harness element (skill, AGENTS.md, extension, etc.).
- After applying, monitor future sessions for recurrence of the same signal.
```

---

## 10. Harness Recommendation Engine

### 10.1 Principle mapping

The recommendation engine maps detected signals to Minimal Harness Principles (see §A.1 for principle definitions):

| Signal type | Principle | Default autonomy grade | Typical recommendation |
|-------------|-----------|----------------------|----------------------|
| `REASONING_AWARENESS_GAP` | ACP-1a | thin | Make missing information accessible via a tool or injected context |
| `MISSING_TOOL_ACCESS` | ACP-1b, GAFI-6b | thin | Add tool or permission; provide skill encouraging the model to request it |
| `LOOP_STALL`, `LOOP_TOOL_REPEAT` | GAFA-5a-ii, GAFI-6a-ii | encouraging | Add positive guidance (not mandatory) to break loops |
| `REASONING_CONTRADICTION_CANDIDATE` (confirmed) | GAFA-5a-i | thin | Surface evidence of the contradiction to the model (clear signal) |
| `REASONING_UNCERTAINTY` (confirmed) | GAFA-5a-ii | encouraging | Encourage model to resolve uncertainty via tools before proceeding |
| `REASONING_RUMINATION` (confirmed) | GAFI-6a-iii | encouraging | Provide a focused tool or technique to help the model exit the loop |
| `ERR_TOOL_FAILURE` (unrecovered) | GAFI-6a-ii | encouraging | Add encouraging guidance to retry or escalate on tool failure |
| `CONTEXT_NEAR_LIMIT` | FUP-7, FUP-8 | thin | Review compaction strategy; consider model with larger context window |
| `THINKING_OFF` + errors | ACP-1a | encouraging | Encourage use of thinking for complex tasks |

### 10.2 Recommendation grading

> **Phase note:** §10.2 (phase-aware grading, escalation thresholds, de-escalation) is **Phase 2**. It requires accumulated `signalRecurrenceCounts` from multi-session runs. Phase 1 emits recommendations using the §10.1 default `autonomyGrade` verbatim and never emits `controlling` (see [pi-log-analyst-mvp-spec.md](./pi-log-analyst-mvp-spec.md) §6).

Each recommendation is graded against the autonomy scale (from Principle AP-4 — see §A.1):

- **thin** — the minimum change needed to surface the signal or capability to the model
- **encouraging** — adds positive guidance without mandating behaviour
- **controlling** — adds mandatory constraints (reserved for cases where encouraging has demonstrably failed; requires multi-session evidence, v0.2 feature)

**Phase-aware grading:** Before assigning an `autonomyGrade`, the recommendation engine consults both `SessionContext.concernPhases` and `SessionContext.concernManifest` to contextualise the recommendation:

1. **Identify the affected concern.** Map the signal type to a concern name using the signal catalogue (§10.1). If no concern mapping is defined, emit the recommendation with the default grade from §10.1.
2. **Look up the current phase** in `concernPhases[concernName]` (within-session state). If absent there, fall back to `concernManifest?.[concernName]?.phase`.
3. **Check recurrence** in `concernManifest?.[concernName]?.signalRecurrenceCounts[signalTypeId]`. A count of ≥ 1 means the signal has appeared in at least one prior reviewed session.
4. **Grade the recommendation:**

| Situation | Assigned `autonomyGrade` |
|-----------|-------------------------|
| Signal is first occurrence (no prior recurrence) | Default from §10.1 (thin or encouraging) |
| Concern is already at the recommended grade or higher | Maintain current grade; note in recommendation body that the intervention is already applied and focus on recurrence evidence |
| Signal has recurred (count ≥ 1) and current phase is `thin` | Escalate to `encouraging` |
| Signal has recurred (count ≥ 2) and current phase is `encouraging-language` or `encouraging-tools` | Escalate to `controlling` (note: still requires agent confirmation per §10.2 original threshold guidance) |
| Signal absent for ≥ 5 reviewed sessions (count unchanged over 5+ `lastReviewedSessionId` updates) | Recommend de-escalation: step back one phase level |

5. **If `concernManifest` is absent** (undefined), fall back to first-occurrence defaults from §10.1 — emit a note in the recommendation body: `"Cross-session recurrence data unavailable (no concern manifest found). Recommendation is based on this session only."`

First-occurrence signals default to **thin** or **encouraging** as indicated in §10.1. Escalation to **controlling** requires confirmed signal recurrence across sessions.

---

## 11. Reasoning Trace Analyser (detailed)

### 11.1 Extraction algorithm and `precedingUserPrompt` definition

Pi sessions involve agentic tool loops: a single user message can trigger multiple assistant turns (reasoning + tool calls → tool results → reasoning + tool calls → ...). The `precedingUserPrompt` on a `ReasoningTrace` is defined as **the most recent `message` entry with `role: "user"` that appears on the active branch before this assistant message**, regardless of how many intermediate tool-result messages appear.

```
// Initialisation (before the branch walk)
lastUserMessage ← ""          // empty string if no user message seen yet
currentThinkingLevel ← "off"  // conservative default; updated by thinking_level_change entries
currentTurn ← 0

For each entry E in branch (root → leaf):
  If E.type == "thinking_level_change":
    currentThinkingLevel ← E.thinkingLevel

  If E.type == "message" AND E.message.role == "user":
    lastUserMessage ← E.message.content (as plain text)

  If E.type == "message" AND E.message.role == "assistant":
    For each content block B in E.message.content:
      If B.type == "thinking":
        Create ReasoningTrace {
          entryId: E.id,
          turnIndex: currentTurn,
          model: E.message.model,
          provider: E.message.provider,
          thinkingLevel: currentThinkingLevel,
          text: B.thinking,
          thinkingSignature: B.thinkingSignature,  // preserved; stripped before agent review
          timestamp: E.timestamp,
          precedingUserPrompt: lastUserMessage,
          followingToolCalls: [C.name for C in E.message.content where C.type == "toolCall"],
          stopReason: E.message.stopReason
        }
    currentTurn += 1
```

### 11.2 Awareness gap detection

An awareness gap is detected when **both** conditions hold:

1. A reasoning trace at turn N contains a statement of intent to verify/check something:
   - Patterns: "I should check", "I need to verify", "I should verify", "I need to look at", "let me check", "I don't know if", "I'm not sure whether"
2. **AND** no tool call that plausibly addresses the stated need appears in the tool calls from the **same assistant message (turn N) OR the next `awarenessLookaheadTurns` turns on the branch** (configurable, default: 2). This lookahead handles the normal agentic pattern where intent in turn N is executed in turn N+1 after tool results arrive.

The lookup for the lookahead turns uses the same tool-call join algorithm as §5.1.6. If fewer than `awarenessLookaheadTurns` turns remain after the current trace, the check uses all available subsequent turns.

This is a heuristic candidate signal requiring agent confirmation.

### 11.3 Plan-action divergence detection

1. Extract sentences from the reasoning trace at turn N that begin with imperative markers: "I will", "I'll", "Let me", "I should", "I am going to", "My plan is to".
2. For each extracted intent sentence, build a keyword set: tool names mentioned, file path fragments, and strong action verbs ("create", "delete", "modify", "check", "verify", "run", "install").
3. Collect tool calls from the **same assistant message (turn N) AND the next `planLookaheadTurns` turns on the branch** (configurable, default: 2). For each tool call, build a keyword set from the tool name and serialised arguments.
4. A "plausible match" exists between an intent and a tool call if their keyword sets share at least one non-trivial term (after applying the stopword filter from §11.4).
5. Flag as `REASONING_ABANDONED_PLAN` (candidate) if any intent sentence has **no plausible match** across all collected tool calls in the lookahead window.

**Example:** Intent "I'll read the config file" at turn 3 has keywords {"read", "config", "file"}. Turn 4's tool call `read` with argument `config.json` has keywords {"read", "config.json"}. Intersection: {"read"} — match found, no flag.

This is a heuristic candidate signal.

### 11.4 Rumination detection

1. Tokenise each trace text (whitespace + punctuation split, lowercase).
2. **Apply stopword filter:** remove common words ("i", "the", "a", "an", "is", "it", "to", "and", "or", "of", "in", "for", "with", "this", "that", "will", "can", "be", "do", "my", "me", "we", "our", "have", "has", "not", "so", "if", "as", "at", "by", "up", "on", "no", "am", "are", "was", "were", "just", "also", "but", "from", "let").
3. Build unigram sets from the filtered tokens.
4. Exclude traces with fewer than 50 filtered tokens from pairwise comparison (too short for meaningful similarity).
5. Compute pairwise Jaccard similarity: `|A ∩ B| / |A ∪ B|` over filtered token sets. This is O(n²) in the number of traces.
6. Find all cliques of ≥ 3 traces where every pairwise Jaccard > threshold. This requires checking all triples — O(n³) — but n (traces per session) is small in practice (rarely > 50), making this acceptable. A simple triple loop suffices; no graph-clique algorithm is needed.
7. If any clique of ≥ 3 traces is found, raise `REASONING_RUMINATION` signal. The signal's `entryIds` contains the entry IDs of all traces in the clique. No intermediate "marking" of pairs produces output — only the ≥ 3-trace clique check fires the signal.

The threshold (0.4) and stopword list are configurable. Agent confirmation is always recommended for this signal.

### 11.5 Contradiction detection (`REASONING_CONTRADICTION_CANDIDATE`)

A contradiction is when the model's reasoning commits to position X, explicitly reverses course ("actually, I should do Y"), but the subsequent action still implements X — the original, now-abandoned intent.

**Detection algorithm:**

1. Scan the reasoning trace for **self-reversal markers**: "actually", "wait", "on second thought", "never mind", "hmm, actually", "but wait", "hold on", "let me reconsider", "I was wrong", "that's not right", "that won't work".
2. Split the trace at the **last** self-reversal marker into `pre-reversal` (everything before the last marker) and `post-reversal` (everything after it). Using the last marker correctly identifies the model's final committed intent after all reversals.
3. Extract the dominant intent keyword set from each segment (using the imperative-sentence extraction from §11.3).
4. A contradiction is **same-topic reversal followed by same-topic action**. Flag `REASONING_CONTRADICTION_CANDIDATE` when **all** of the following hold:
   - Both segments have non-empty intent keyword sets.
   - The pre-reversal and post-reversal keyword sets have Jaccard similarity ≥ 0.25 (same topic — the model reversed on the *same* concern, not just changed subject).
   - `followingToolCalls` keyword set has Jaccard similarity ≥ 0.2 with the **pre-reversal** set AND < 0.2 with the **post-reversal** set (i.e., the model acted on the abandoned intent, not the revised one).

**Why this condition works:** A low-Jaccard pre/post pair (model moved to a new topic after "actually") is normal reasoning — not flagged. A high-Jaccard pair where actions match the post-reversal intent is also fine — the model updated correctly. Only the pathological case (same topic, reversed, but acted on original) is flagged.

**Limitation:** Self-reversal markers in explanatory or pedagogical context ("actually, let me show you a better approach") may still produce false positives. Agent confirmation is required.

---

## 12. Configuration

### 12.1 Default configuration

`~/.pi/agent/settings.json` or `.pi/settings.json`:

```json
{
  "packages": ["npm:@earendil-works/pi-log-analyst"],
  "pi-log-analyst": {
    "mode": "deterministic",
    "severityThreshold": "medium",
    "steerSeverityThreshold": "high",
    "runOnAgentEnd": false,
    "runOnShutdown": false,
    "actions": {
      "steer": false,
      "writeFindings": true,
      "extractEvidence": false,
      "harnessRecommendations": false
    },
    "reasoning": {
      "extract": true,
      "includeInAgentReview": true,
      "maxTraceLength": 10000
    },
    "deterministic": {
      "loopRepeatThreshold": 3,
      "stallTurnThreshold": 4,
      "additionalProductiveTools": [],
      "costThreshold": 0.50,
      "contextWindowFraction": 0.8,
      "contextWindowOverrides": {},
      "contextEntriesPerSignal": 3,
      "awarenessLookaheadTurns": 2,
      "planLookaheadTurns": 2,
      "maxSteersPerSignalType": 2,
      "customDetectors": [],
      "disabledSignalIds": []
    },
    "agent": {
      "maxInputTokens": 50000,
      "confirmBeforeAnalysis": false,
      "dryRun": false,
      "suppressSameFamilyWarning": false
    }
  }
}
```

### 12.2 Per-invocation override

Config options can be overridden when calling tools or commands. Inline flags take precedence over package settings.

**Scope of tool-parameter overrides:** The `analyse_session_log` tool's `actions` parameter (§7.1) is a flat string array that enables or disables action types (e.g., `["write-findings", "steer"]`). It does **not** override action sub-options such as output paths, `contextEntriesPerSignal`, or `extractCandidates`. Those sub-options always use the values from the package config (`~/.pi/agent/settings.json` or `.pi/settings.json`). To override sub-options, users must update the config file or invoke the action via `/log-analyse` commands with explicit flags.

---

## 13. Output Examples

### 13.1 Deterministic signal output (JSON)

```json
{
  "sessionId": "019e237e-849e-765f-9b7f-2ed7e19aed7a",
  "analysedAt": "2026-05-13T23:00:00.000Z",
  "mode": "deterministic",
  "signals": [
    {
      "id": "REASONING_AWARENESS_GAP",
      "severity": "high",
      "candidate": true,
      "description": "Model stated intent to verify file existence but made no corresponding tool call",
      "evidence": "Reasoning trace at turn 3: 'I should verify whether the file exists before proceeding'",
      "entryIds": ["a1b2c3d4"],
      "recommendation": "Agent confirmation recommended. If confirmed: add tool call to verify file existence before proceeding."
    }
  ],
  "parseWarnings": []
}
```

### 13.2 Steer message (injected into session)

```
📋 Log Analyst — Post-turn Review

🔴 HIGH (confirmed): The model planned to verify file existence in its reasoning trace but made no
   corresponding tool call. If this file is important for the current task, consider verifying it
   exists now before continuing.

⚠️  Note: This assessment was generated by pi-log-analyst. Disregard if already addressed.
```

### 13.3 Harness recommendation (markdown excerpt)

```markdown
## Recommendation: Surface file-existence uncertainty (HIGH, confirmed)

**Signal:** REASONING_AWARENESS_GAP — confirmed by agent review

**Principle:** ACP-1a — For the agent to address a problem, it needs awareness of the problem
(i.e. it needs access to signals that the problem exists).

**Evidence:** Reasoning traces at turns 3, 5, and 7 noted uncertainty about whether target files
existed, but no tool call to verify existence followed in any of these turns.

**Recommended change (thin — minimum intervention):**
Add a note to `AGENTS.md` or the project skill: "Before modifying a file, confirm it exists
with a `read` or `bash ls` call." This surfaces the problem clearly without mandating behaviour.

**Harness element:** `skill` or `AGENTS.md` context file
**Autonomy grade:** thin
**Priority:** High

---
*If this signal recurs across multiple sessions after adding the above guidance, escalate to
`encouraging` (explicit positive framing) or `controlling` (mandatory pre-check tool) per
principles GAFA-5a-ii through 5a-iv.*
```

---

## 14. Privacy and Security

- The package reads `.jsonl` files which may contain sensitive session content, tool outputs, and reasoning traces.
- In agent mode, log excerpts (including reasoning trace text, but **not** `thinkingSignature`) are sent to the configured LLM provider. Users should be aware that reasoning traces may contain sensitive information and should select an appropriate provider accordingly.
- The package **never** writes to session files. It is strictly read-only with respect to session data.
- Evidence extraction files are written only to user-configured paths.
- `thinkingSignature` values are stripped before sending to the agent reviewer (§5.2.5) and preserved in evidence extraction files.
- No telemetry or external reporting of any kind.

---

## 15. Testing Strategy

The package includes a test suite in `extensions/pi-log-analyst/__tests__/`:

- **`parser.test.ts`** — Unit tests for the JSONL parser: valid sessions, malformed lines, truncated files, unknown entry types, tree resolution across branches.
- **`detectors.test.ts`** — Unit tests for each deterministic detector using fixture sessions in `fixtures/`. Each signal type should have at least one fixture that triggers it and one that does not.
- **`reasoning.test.ts`** — Unit tests for trace extraction, awareness gap detection, plan-action divergence, and rumination detection, using synthetic reasoning traces.
- **`fixtures/`** — A set of representative `.jsonl` session files covering: normal sessions, sessions with tool failures, sessions with reasoning traces (including thinking blocks), sessions with loops, sessions with context compaction, and malformed/truncated sessions.

Agent mode is not unit-tested against a live LLM. Integration testing of the agent detector should be done manually against a reference session with known issues.

---

## 16. Implementation Phases

> **Implementation status (2026-05-14):** Specification phase complete and reconciled with [pi-log-analyst-mvp-spec.md](./pi-log-analyst-mvp-spec.md). **No package code or tests exist yet.** See MVP spec §11 for the build checklist and current status.

> **Authoritative MVP scope:** [pi-log-analyst-mvp-spec.md](./pi-log-analyst-mvp-spec.md) is the governing Phase 1 deliverable spec. The list below is the technical phase reshuffle that aligns this full spec with the MVP. On any conflict, the MVP spec wins.

### Phase 1 (MVP)
- Session parser (all entry types, error handling policy, tree/leaf resolution)
- Concern-state custom entry parsing → `SessionContext.concernPhases` (§4.2.2)
- Concern manifest **reader** (§4.5)
- Reasoning trace **extractor only** (§11.1 algorithm); the §11.2–§11.5 detectors (awareness gap, plan-action divergence, rumination, contradiction) are deferred to Phase 2 alongside the agent confirmer (Phase A decision Q1; AP-4, AP-3)
- Deterministic non-candidate detectors (ERR_*, LOOP_*, CONTEXT_*, COST_HIGH, BASH_ERROR_EXIT, THINKING_OFF, MODEL_SWITCH); no REASONING_* signals in Phase 1
- Unified `Signal` type (§7.5) used by all detectors
- `write-findings` action (JSON + markdown)
- **Simplified harness recommendations** — §10.1 mapping for non-candidate signals only, using default `autonomyGrade` verbatim, never emitting `controlling` (see MVP spec §6)
- Concern manifest **writer (limited):** updates `lastReviewedSessionId` and increments `signalRecurrenceCounts` per run; writes nothing else (no `escalationHistory`, no `phase`)
- Signal → concern mapping table (bundled `signal-concerns.json`; see MVP spec §6)
- Action-level error handling (§6.6)
- Tools: `analyse_session_log`, `list_sessions`, `extract_reasoning_traces` (§7.1, §7.6)
- Commands: `/log-analyse`, `/log-traces`
- Test suite with fixtures

### Phase 2
- Reasoning trace heuristic detectors (§11.2–§11.5: awareness gap, plan-action divergence, rumination, contradiction) — REASONING_* candidate signals
- Agent detector (prompt builder, TypeBox validation, retry on schema failure)
- Hybrid mode
- Candidate signal confirmation flow (`candidateSignalDisposition`)
- `extract-evidence` action (with `extractCandidates` option)
- `steer` action (with all anti-patterns enforced; steer↔runOnAgentEnd interaction per §6.1)
- **`runOnAgentEnd` per-turn analysis infrastructure** (required by steer; moved from Phase 3)
- Live extension lifecycle hooks (`session_start`, `agent_end`, `session_shutdown`, `tool_result`)
- Steer-dedup persistence machinery (§7.4 `pi.appendEntry("pi-log-analyst", ...)` state log + `session_start` replay)
- Full harness recommendation engine — §10.2 phase-aware grading, escalation thresholds, de-escalation, full manifest writer (`escalationHistory`, etc.)
- Additional tools/commands deferred from Phase 1: `list_session_signals`, `/log-signals`, `/log-report`
- `thinkingSignature` stripping for agent input (§5.2.5)
- Agent cost estimation + `confirmBeforeAnalysis` / `dryRun` options (§6.5)
- `localOnly` mode (deterministic-only; no external API calls for trace content)
- Same-provider-family reviewer warning

### Phase 3
- Multi-session aggregation (trend signals, escalation grading)
- Custom detector registration API (§5.1.7)
- Configurable steer triggers beyond default rules

---

## 17. Resolved Questions

All previously open questions are now resolved:

1. **Agent model selection:** Emit a `ParseWarning`-level notice (not a hard block) if `agentModel` resolves to the same provider family as the analysed session. Suppressible via `agent.suppressSameFamilyWarning: true`.

2. **Real-time vs post-hoc:** `runOnAgentEnd` remains off by default. It is implicitly enabled only when `steer: true` is configured (deterministic analysis only; never agent-mode per-turn).

3. **Scope of harness recommendations:** Recommend-only in v0.1. Direct application (e.g., appending to `AGENTS.md`) is deferred to v0.2 with explicit user confirmation.

4. **Cross-session baselines:** Deferred to v0.2 multi-session aggregation feature.

5. **Reasoning trace privacy:** `localOnly` mode is in Phase 2 scope. When `mode: "deterministic"` is already set, no trace content leaves the package; `localOnly` extends this guarantee to hybrid/agent config.

6. **Session file discovery:** Resolved — `list_sessions` tool is included in Phase 1 (§7.6).

---

## Appendix A: Minimal Harness Principles Reference

This appendix summarises the [Minimal Harness Principles](./minimal-harness-principles.md) and their codes, as used in §10. All references in this spec use the codes defined here.

### A.1 Principles and codes

**ACP — Awareness and Capability Principle**
> For an agent to address a problem, it needs: (a) awareness of the problem (access to signals that the problem exists), and (b) the capability to remedy it (necessary permissions and tools).

- `ACP-1a` — Awareness: the agent must have access to signals that a problem exists
- `ACP-1b` — Capability: the agent must have the tools and permissions to address the problem

**AP — Autonomy Principles**
> The model is capable and, where the risk profile allows, should be given autonomy. The harness should only address problems not already solved by the model, and should be as minimal as possible.

- `AP-2` — Default to model autonomy
- `AP-3` — Only harness what the model doesn't already solve
- `AP-4` — Harness should be minimal: thin → encouraging → controlling (in escalation order)

**GAFA — Graded Autonomy For Awareness**
> Adopt an autonomy-first approach to awareness:

- `GAFA-5a-i` — Make clear evidence of the problem available to the agent
- `GAFA-5a-ii` — Where the agent doesn't access the evidence, encourage via good practice rather than mandates
- `GAFA-5a-iii` — Where encouragement fails, provide focused tools/techniques
- `GAFA-5a-iv` — Where that fails, make access to the evidence mandatory

**GAFI — Graded Autonomy For Implementation**
> Adopt an autonomy-first approach to remediation:

- `GAFI-6a-i` — Allow the agent to decide how to address a known problem
- `GAFI-6a-ii` — Where the agent doesn't address it consistently, encourage via good practice
- `GAFI-6a-iii` — Where encouragement fails, provide focused tools/techniques
- `GAFI-6a-iv` — Where that fails, make remediation mandatory
- `GAFI-6b` — If the agent lacks the capability to address the problem, start at `GAFI-6a-iii`

**FUP — Flexibility and Usability Principles**
> The harness should be appropriate for the model's capabilities and settings; it should be revisited as models improve; it should be supported by logging and analysis tools.

- `FUP-7` — Harness should match the model's capabilities and settings
- `FUP-8` — Harness should be revisited as models improve
- `FUP-9` — Harness should be supported by logging and analysis tools (this package fulfils FUP-9)
