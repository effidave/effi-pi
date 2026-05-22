# AutoDream: Analysis and Specification Questions

## 1. What We've Read

### 1.1 GitHub Issue #34556 — Sean Pembroke's 59-Compaction Field Report

A power user running Claude Code 12–18h/day across two machines, managing 6 active projects and 31 "intelligence scouts" (sub-agents), documented 59 context-window compactions over 26 days. Because Claude Code had no persistent memory across compactions, he built his own 3-tier system from scratch:

| Tier | Contents | Load strategy |
|------|----------|---------------|
| L1 `MEMORY.md` | ~100 lines: pointers, critical rules, last 5 events, relational cues | Always loaded |
| L2 `memory/*.md` | ~15 topic files: project summaries, people profiles, infrastructure | On-demand by topic |
| L3 Vault (OneDrive) | 127 narratives, 59-entry compaction log, 1477-line changelog, ADRs | Archival / cross-machine sync |

He also built:
- **compaction_watcher.py** — monitors JSONL files for compaction markers, logs timestamps and "last words"
- **Context Compression Language (CCL)** — a 4-tier shorthand (T0–T3) that compresses system prompts 65–72%
- **Session Protocol** — codified boot/mid-session/post-compaction procedures in CLAUDE.md

Key insight: *"the filing cabinet survives compaction"* — files are the truth; the context window is a working copy. His requests were: structured memory, auto pre-compaction save, cross-session event bus, user profile persistence, and tiered memory with automatic summarisation.

### 1.2 Houstoten's Gist — microcompact.ts Internals

This is Claude Code's *context management* layer (not memory consolidation per se, but adjacent and important for understanding the ecosystem):

- **Time-based microcompact**: When the gap since the last assistant message exceeds a threshold (cache is cold), it content-clears all but the most recent N compactable tool results, mutating messages directly.
- **Cached microcompact**: Uses the Anthropic `cache_edits` API to *remove* tool results server-side without invalidating the prompt cache prefix — no local mutation, pure API-layer deletion.
- The lock between the two paths is careful: if time-based fires, cached-MC state is reset because the server cache has been invalidated anyway.
- `COMPACTABLE_TOOLS` is a whitelist (file reads, shell, grep, glob, web search/fetch, file edit/write) — tool results for these are candidates for clearing.

Key insight: Anthropic's approach to context pressure is *surgical deletion at the API layer* rather than summarisation. AutoDream is the complementary *knowledge extraction* step — it runs *between* sessions, not during them.

### 1.3 AUTO-DREAM Source Files

#### `config.ts`
Minimal leaf module: `isAutoDreamEnabled()` checks the user's explicit `autoDreamEnabled` setting, falling back to a GrowthBook feature flag (`tengu_onyx_plover`). Intentionally avoids importing heavy dependencies so UI components can query the enabled state cheaply.

#### `consolidationLock.ts`
The lock file's **mtime IS `lastConsolidatedAt`** — elegant dual-use. Key mechanisms:
- `readLastConsolidatedAt()` — one `stat` call per turn (cheap)
- `tryAcquireConsolidationLock()` — write PID → mtime=now; verify no race; return prior mtime for rollback
- `rollbackConsolidationLock(priorMtime)` — rewinds mtime to pre-acquire on failure; `priorMtime=0` → unlink
- `listSessionsTouchedSince(sinceMs)` — scans per-cwd transcripts by mtime (not birthtime, which is unreliable on ext4)
- Stale lock detection: if holder PID is dead or lock is >1h old, reclaim

#### `autoDream.ts`
The orchestration layer:
- **Gate order (cheapest first)**: (1) KAIROS/remote/memory-enabled/feature flag; (2) time gate (≥24h since lastConsolidatedAt); (3) scan throttle (don't re-scan sessions more than once per 10min if time gate passes but session gate doesn't); (4) session gate (≥5 sessions touched since last consolidation, excluding current); (5) lock acquisition
- Fires a **forked subagent** (`runForkedAgent`) with `skipTranscript: true` — the dream run doesn't pollute the main session transcript
- Tool constraints: Bash is read-only only (ls, find, grep, cat, stat, wc, head, tail)
- `canUseTool` is restricted to the memory directory via `createAutoMemCanUseTool`
- Progress is tracked via `DreamTask` (registered in app state so UI can show it)
- On success: appends an inline `"Improved N memories"` system message to the main session
- On abort (user-killed): no double-rollback; DreamTask.kill already handled it
- On error: rollback mtime, rely on scan throttle as backoff

#### `consolidationPrompt.ts`
Four-phase prompt sent to the forked subagent:
1. **Orient** — `ls` memory dir, read the index (`CLAUDE.md` or equivalent entrypoint), skim existing topic files to avoid duplicates
2. **Gather recent signal** — priority: daily logs → drifted existing memories → targeted transcript grepping (not wholesale reading)
3. **Consolidate** — write/update topic files; convert relative dates to absolute; delete contradicted facts
4. **Prune and index** — keep the index under N lines and ~25KB; one line per entry (~150 chars max); entries are pointers not content dumps

---

## 2. Synthesised Architecture Patterns

Before the questions, here are the patterns that recur across all sources and that any spec should address:

| Pattern | AutoDream implementation | Generalisation |
|---------|--------------------------|---------------|
| **Trigger gating** | Time (24h) + session count (5) + lock | Any async consolidation needs multi-gate: time, volume, exclusivity |
| **Cheapest gate first** | Stat → scan → lock | Avoid expensive I/O until cheap checks pass |
| **Forked subagent** | `runForkedAgent`, `skipTranscript` | Consolidation runs in isolation, doesn't pollute working context |
| **Read-only tool constraint** | Bash restricted to ls/grep/cat/stat | Consolidation agents should not mutate source material |
| **Mtime as timestamp** | Lock file mtime = lastConsolidatedAt | Single file, no schema migration, atomic with the lock |
| **Index ≠ content** | Entrypoint is pointers only, ~150 chars/entry | Keep navigational layer thin; detail lives in topic files |
| **Absolute dates** | "yesterday" → ISO date | Memories must be self-contained across time |
| **Contradiction resolution** | Delete the wrong fact, fix at source | Newer information supersedes; don't accumulate noise |
| **Rollback on failure** | Rewind mtime so time-gate re-fires | Resilience: a failed run doesn't block the next attempt indefinitely |

---

## 3. Specification Questions

These questions are organised by dimension, then by use case where they diverge. The goal is to surface all the decisions you need to make before writing a spec.

---

### 3.1 Scope and Context

**Q1. What is the unit of memory?**
AutoDream is per-project (keyed by git root via `getOriginalCwd()`). For the use cases below, what is the appropriate scope?
- Memory consolidation: per-project? per-user? per-workspace (multiple repos)?
- Routine detection: per-user behaviour? per-project workflow? per-team?
- Anti-pattern classification: per-codebase? per-language? global (reusable across projects)?
- Correspondence reconciliation: per-email-thread? per-project? per-stakeholder?

**Q2. What is the temporal scope of a "session" or "event"?**
AutoDream uses JSONL transcript files as the unit of a session. For each use case, what is the equivalent atom of input?
- A Copilot/pi session transcript?
- An email (with thread as context)?
- A git commit or PR?
- A calendar event / meeting notes file?
- A code review cycle?

**Q3. Is this per-machine, per-user, or shared?**
Sean Pembroke's pain point was that L1/L2 memories were machine-specific; only L3 synced via OneDrive. Do you want:
- A single authoritative memory store (cloud-synced)?
- Local-first with periodic push?
- Per-machine siloed, with explicit merge ceremonies?
- Role-separated stores (e.g. technical memory vs. business correspondence) with different sync policies?

---

### 3.2 Trigger Mechanisms

**Q4. What should trigger each consolidation type?**
AutoDream uses: elapsed time ≥ 24h AND session count ≥ 5. For each use case, which triggers apply?

| Trigger type | Memory consolidation | Routine detection | Anti-pattern detection | Correspondence reconciliation |
|---|---|---|---|---|
| Elapsed time | ✓ (24h) | ? | ? | ? |
| Event count (sessions, emails, commits) | ✓ (5 sessions) | ? | ? | ? |
| Explicit user invocation (`/dream`) | ✓ | ? | ? | ? |
| Arrival of new material (new email) | — | — | — | ? |
| Scheduled (nightly, weekly) | ? | ? | ? | ? |
| Milestone event (PR merged, sprint close) | — | ? | ? | — |
| Contradiction detected | — | — | ✓ | ? |

**Q5. Should different consolidation types have different cadences?**
- Memory consolidation might run nightly (24h gate)
- Routine detection might run weekly (pattern requires more data)
- Anti-pattern flagging might run on every commit or PR
- Correspondence reconciliation might run on email receipt (near-realtime)

**Q6. What is the minimum "signal" before a run is worth triggering?**
AutoDream requires ≥5 sessions. This prevents wasted runs when nothing meaningful has happened. What are the equivalents?
- Correspondence: ≥1 new email (always worth processing) or ≥N emails in a batch?
- Anti-pattern: any new code, or only after ≥N lines changed?
- Routine detection: how many data points before a pattern is statistically meaningful?

**Q7. Should triggers be composable (AND) or alternative (OR)?**
AutoDream uses AND (time AND sessions AND lock). Should correspondence reconciliation OR between triggers (new email OR 24h since last check)?

---

### 3.3 Source Material

**Q8. What are the input sources for each use case?**
AutoDream's sources are: session JSONL transcripts + existing memory files + daily logs. For each use case:
- **Memory consolidation**: same as AutoDream, or also git log, PR descriptions, code comments?
- **Routine detection**: session transcripts, git history, calendar data, file system access patterns?
- **Anti-pattern detection**: source code files, test results, linting output, PR review comments, build logs?
- **Correspondence reconciliation**: email files (EML/MBOX), calendar invites, Teams/Slack threads, existing project memory?

**Q9. How do you handle source material at different levels of structure?**
- Session transcripts are semi-structured JSONL (well-defined schema)
- Emails are structured (headers, threading) but body is free text
- Code is highly structured (AST-parseable)
- Meeting notes may be unstructured markdown
Does each use case need a dedicated parser/extractor, or can all sources be treated as text with metadata?

**Q10. How do you handle source material that is too large to read wholesale?**
AutoDream's answer: "grep narrowly, don't read whole files." The consolidation prompt explicitly instructs targeted grepping over JSONL. For other sources:
- For a large codebase: do you pre-index (embeddings, symbol tables) or grep on demand?
- For a long email thread: summarise the thread first, then reconcile?
- For a large git history: only look at changes since last consolidation?

**Q11. What is the "freshness window" for each source?**
AutoDream uses `listSessionsTouchedSince(lastConsolidatedAt)` — only sessions newer than the last run. Should all use cases use a similar incremental approach, or does correspondence reconciliation need to re-examine old emails when project context changes?

---

### 3.4 Memory Structure and Output Format

**Q12. Should all use cases share a single memory store, or have separate stores?**
Pros of shared: cross-referencing is easier (a pattern spotted in code can be linked to a decision in correspondence). Pros of separate: different access patterns, retention policies, and sensitivity levels.

**Q13. What is the index structure?**
AutoDream maintains a single entrypoint file (≤N lines, ≤25KB, ~150 chars per pointer). Options:
- Single flat index (current AutoDream approach)
- Hierarchical index (index of indexes, one per use case)
- Tag-based (memories tagged with source type, project, date, entity)
- Graph-based (entities and relationships, queryable)

**Q14. What is the memory file format?**
AutoDream uses markdown topic files. Should anti-pattern records be structured differently (e.g. YAML with severity, category, examples, remediation)? Should correspondence reconciliation output structured change-detection records?

**Q15. What is the lifecycle of a memory entry?**
AutoDream: merge new signal into existing topic files, convert relative dates, delete contradicted facts. For each use case:
- **Routine detection**: routines evolve — do you version them or overwrite?
- **Anti-pattern records**: do they expire when the pattern is fixed, or are they archived as historical?
- **Correspondence**: do you keep the full reconciliation history or just the current state?
- Should there be a TTL (time-to-live) on any memory type?

**Q16. How do you handle contradiction?**
AutoDream: "fix the wrong one at the source — if two files disagree, fix the wrong one." This assumes a clear truth. What happens when:
- A correspondence email contradicts a project decision that was previously recorded?
- A routine that used to be the norm is now an exception?
- An anti-pattern that was flagged is disputed by the team?
Is contradiction itself a first-class memory type ("as of [date], X was superseded by Y")?

---

### 3.5 The Consolidation Agent

**Q17. Should all use cases use the same forked-subagent pattern?**
AutoDream forks a subagent with `skipTranscript: true`, read-only Bash, and restricted tool access. This isolation is important. Should:
- Correspondence reconciliation also be a forked subagent? Or is it lightweight enough to inline?
- Anti-pattern detection need write access (to create issue files, annotate code)?
- Routine detection need access to external APIs (calendar, analytics)?

**Q18. What tools should each consolidation type be allowed?**
AutoDream whitelist: ls, find, grep, cat, stat, wc, head, tail + file write/edit to the memory directory only.
- Correspondence reconciliation: needs to read email files — should it also be allowed to mark emails as "processed" in some index?
- Anti-pattern detection: should it be allowed to create GitHub issues, open PRs, or annotate files?
- Routine detection: read-only seems appropriate, but what about writing a "routines detected" file?

**Q19. What is the right prompt structure for each use case?**
AutoDream's 4-phase prompt (Orient → Gather → Consolidate → Prune) works well for memory. For other use cases:
- **Routine detection**: might need a "compare with baseline" phase and a "classify novelty" phase
- **Anti-pattern detection**: might need a "match against known pattern library" phase and a "severity/priority" phase
- **Correspondence reconciliation**: needs a "thread/project linkage" phase and a "delta from last state" phase
What phases are common to all (Orient, Prune/Index) and what phases are use-case specific?

**Q20. Should consolidation agents be able to call other consolidation agents?**
For example: a correspondence reconciliation run discovers a change of strategy. Should it be able to trigger a memory consolidation run immediately, rather than waiting for the next scheduled run? This raises questions about recursion limits and loop detection.

---

### 3.6 Use-Case Specific: Routine Detection

**Q21. What constitutes a "routine"?**
Examples: always running tests before committing, always working on project X on Monday mornings, always asking for a specific type of briefing at session start. Is a routine:
- A temporal pattern (time of day, day of week)?
- A sequential pattern (always do A before B)?
- A frequency pattern (X happens ≥ Y times per week)?
- A co-occurrence pattern (when working on project A, always need resource B)?

**Q22. What data is needed to detect routines?**
Session transcript content alone, or also:
- File system access patterns (what files are opened in what order)?
- Git commit timing and scope?
- Tool use sequences within sessions?
- Cross-session behavioural signatures?

**Q23. What should happen when a routine is detected?**
- Write a "routine record" to memory?
- Surface it as a proactive suggestion at session start ("You usually do X around this time")?
- Use it to pre-load relevant context?
- Alert when the routine is broken (anomaly detection)?

**Q24. How do you distinguish a routine from a coincidence?**
Minimum frequency threshold? Statistical significance? Manual confirmation? A "candidate routines" staging area before promotion to confirmed routines?

---

### 3.7 Use-Case Specific: Anti-Pattern Detection and Classification

**Q25. What is an anti-pattern in your context?**
- Code-level (e.g. God objects, inconsistent error handling, hardcoded secrets)?
- Process-level (e.g. PRs merged without review, tests skipped under pressure)?
- Decision-level (e.g. repeatedly solving the same problem differently)?
- Interaction-level (e.g. always needing to re-explain the same context to the AI)?

**Q26. Should anti-patterns be detected from a fixed library or discovered dynamically?**
Options:
- Fixed taxonomy (pre-defined list, agent classifies observations against it)
- Dynamically discovered (agent notices repeated bad patterns and names them)
- Hybrid (fixed taxonomy + "other" bucket that gets promoted when frequency exceeds threshold)

**Q27. What is the output of anti-pattern detection?**
- A classified list with severity, frequency, last occurrence?
- Remediation suggestions?
- Trend data (is this pattern getting better or worse over time)?
- Alerts to specific people or systems?

**Q28. Who acts on anti-pattern records?**
- The AI itself (proactively avoids or flags the pattern mid-session)?
- The developer (surfaces in a dashboard or report)?
- A team process (creates a ticket, triggers a retrospective agenda item)?

---

### 3.8 Use-Case Specific: Correspondence Reconciliation

**Q29. What is the "correspondence" input?**
- Email (structured: sender, recipients, subject, thread-id, date, body)?
- Slack/Teams messages (less formally structured, higher volume)?
- Calendar invites and meeting notes?
- External documents (shared Google Docs, Notion pages)?
How does the input format affect the reconciliation approach?

**Q30. What is the "existing context" being reconciled against?**
- The project memory files (L1/L2 in Sean's model)?
- A specific CLAUDE.md or project spec?
- A combination of all memory, code, and docs?

**Q31. What constitutes a "salient issue" in an email?**
The user mentions: "a change of strategy" as an example. Other examples might be:
- A new constraint or requirement not previously captured
- A decision that contradicts an existing project assumption
- A new stakeholder or a change in stakeholder authority
- A deadline change
- A sentiment shift (previously supportive stakeholder now expressing concern)
Should the agent be given a classification taxonomy, or should it discover saliency relative to existing context?

**Q32. What should the reconciliation output look like?**
Options:
- Inline annotations on the email ("This contradicts decision X from memory/decisions.md")
- A reconciliation report file ("Changes detected since last correspondence review")
- Direct updates to memory files ("Updated stakeholder-registry.md with new contact")
- A "pending decisions" queue for human review before the memory is updated
- All of the above, as separate outputs with different audiences?

**Q33. How do you handle emails that require action vs. emails that are purely informational?**
- Informational: update context, no action needed
- Action-required: create a task record, flag for session start
- Decision-required: surface in a "pending decisions" file for human confirmation before memory is updated

**Q34. How do you handle sensitive or confidential correspondence?**
- Should correspondence ever be written verbatim into memory files that might be committed to a repo?
- Should there be a "sensitive" flag that keeps certain reconciliation outputs out of the main memory store?
- Who has read access to the reconciliation outputs?

**Q35. How do you handle threading and conversation history in correspondence?**
An email may only make sense in the context of a thread. Does the agent:
- Receive the full thread as context?
- Look up the thread from a local store?
- Only process the delta (new emails since last run)?

---

### 3.9 Operational and Engineering Concerns

**Q36. What is the locking and concurrency model?**
AutoDream uses a single per-project lock file whose mtime is the timestamp. If you have multiple consolidation types running independently, do you need:
- One lock per consolidation type?
- A global lock (only one consolidation of any type at a time)?
- A dependency graph (correspondence reconciliation must wait for memory consolidation to complete, so it has up-to-date context)?

**Q37. What is the rollback/recovery model?**
AutoDream rolls back by rewinding the lock file mtime, so the time-gate re-fires on the next scan throttle cycle. For each use case:
- What constitutes a "failed" run (exception, partial write, timeout)?
- What is the safe rollback state?
- Are partial writes safe (e.g. a correspondence reconciliation that updated 3 of 10 email records before crashing)?

**Q38. How do you prevent runaway costs?**
AutoDream fires a full Claude subagent invocation — not cheap. Gates (time + sessions) prevent over-triggering. For each use case:
- What is the expected token cost per run?
- Should lower-cost models be used for routine/anti-pattern detection vs. the main model for memory consolidation?
- Should there be a monthly budget cap per consolidation type?
- Is there a cheaper pre-filter (grep, regex, embeddings similarity) that can gate the expensive LLM call?

**Q39. How do you handle model version changes?**
If the underlying model changes, memory files written by an older model version may need to be re-processed. Is this:
- Ignored (memory is human-readable markdown, model-agnostic)?
- Versioned (each memory file records which model version wrote it)?
- Handled by a migration consolidation run?

**Q40. What observability do you need?**
AutoDream logs: hours since last, sessions to review, cache read/created tokens, output tokens. It emits analytics events. For each use case, what do you want to monitor?
- Runs triggered vs. runs skipped (gate failures)
- Files touched per run
- Token costs per run and per month
- False positive rate for anti-pattern / correspondence alerts
- User dismissal rate (did the agent flag something the user ignored — suggests noise)

---

### 3.10 User Experience and Integration

**Q41. How should consolidation results be surfaced to the user?**
AutoDream injects an inline `"Improved N memories"` system message. Options for other use cases:
- Silent (just updates files, no notification)
- Inline message at session start ("3 correspondence items reconciled since your last session")
- A dedicated dashboard or status view
- Push notification / OS notification for urgent items (e.g. a strategy-changing email)

**Q42. Should the user be able to review and approve changes before they are committed to memory?**
AutoDream writes directly. For correspondence reconciliation, there may be a desire for human-in-the-loop review, especially for:
- Contradiction resolution (the agent might pick the wrong "truth")
- Sensitive business decisions
- Stakeholder profile updates (might be politically sensitive)
Is there a "staging" or "draft" mode where the agent proposes changes and the user approves them at session start?

**Q43. How does the user provide feedback on consolidation quality?**
If the agent routinely misclassifies a pattern, or consistently misses the salient point in emails, how does the user correct it? Options:
- Explicit correction in session ("The pattern you flagged as anti-pattern X is actually intentional")
- A `corrections.md` file the agent reads as part of Orient
- Dismissal UI that feeds back into a "known false positives" list

**Q44. Should consolidation be triggerable manually for all use cases?**
AutoDream has a manual `/dream` command. Should each use case have an equivalent?
- `/consolidate` or `/dream` (memory)
- `/routines` (routine detection)
- `/antipatterns` (anti-pattern scan)
- `/reconcile` (correspondence reconciliation)
Or should there be a single `/housekeeping` command that runs all applicable consolidation types?

**Q45. How do you prioritise what gets surfaced at session start?**
If you have multiple consolidation types all writing to memory, and the session start loads L1, how do you decide what goes in L1 vs. L2 vs. L3? Is there a priority ordering:
- Pending decisions (must resolve before proceeding) > Strategy changes > New constraints > Routine reminders > Historical context

---

### 3.11 The Bigger Architecture Question

**Q46. Is this one system or a family of systems?**
The AutoDream pattern (gated background forked subagent, read-only tools, lock file, 4-phase prompt) is clearly a reusable pattern. Should you:
- Implement each use case as a separate module following the same pattern (like separate AutoDream instances with different prompts and sources)?
- Build a generic consolidation engine where use cases are plugins (different trigger configs, source adapters, prompt templates, output handlers)?
- Treat this as a pipeline (correspondence → memory → routine detection → anti-pattern, each feeding the next)?

**Q47. What is the relationship between the use cases?**
- Correspondence reconciliation produces updates to project memory → those updates should feed into routine detection ("we now have a new stakeholder, which changes the communications routine")
- Memory consolidation produces cleaner context → anti-pattern detection is more accurate with better context
- Anti-pattern detection produces records → memory consolidation should incorporate them
Is the right model a DAG of consolidation steps, or are they independent parallel processes?

**Q48. How does this interact with the existing CLAUDE.md / pi skill system?**
- AutoDream already reads a memory entrypoint file. Should the new use cases add sections to the same entrypoint, or have separate entrypoints?
- Correspondence reconciliation output — should it be a pi skill that loads relevant context on demand?
- Anti-pattern records — should they live in CLAUDE.md as standing instructions ("avoid pattern X") or in a separate queryable store?

---

## 4. Suggested Next Steps

1. **Define your top 2–3 use cases** from the list above and answer the scope questions (Q1–Q3) for each. This will clarify whether you need one system or several.

2. **Draw the data flow** for each use case: what comes in, what the agent does, what comes out, and who reads it.

3. **Decide on shared infrastructure**: lock model, memory store structure, index format, and subagent harness — these are common to all use cases and should be designed once.

4. **Write the consolidation prompt template** for each use case using the 4-phase structure (Orient → Gather → [use-case-specific phases] → Prune/Index) as a starting scaffold.

5. **Prototype correspondence reconciliation first** — it has the clearest trigger (email arrival), the clearest input (email file), and the most concrete output (annotated changes). It will validate the pattern before you generalise to the harder use cases (routine detection requires more data; anti-pattern classification requires a taxonomy).

6. **Define the "minimum viable memory" for session start**: what must always be loaded (L1 equivalent), what is loaded on demand (L2), and what is archival only (L3). This determines how much context budget the system consumes.
