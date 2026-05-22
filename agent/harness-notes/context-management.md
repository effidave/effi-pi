---
areaSlug: context-management
signalKind: context-management
severity: info
sessionCount: 1
lastUpdatedAt: 2026-05-19T07:30:00Z
---

## Pattern

Long sessions with many failed bash retries can blow past the context window and trigger automatic compaction, after which earlier reasoning (e.g. the original task spec, decisions made hours earlier) is summarised away. When a session is already in a tool-failure loop, compaction can land mid-loop and the post-compact summary inherits the agent's confusion rather than the user's intent.

## Evidence

- 2026-05-18 (`--C--Users-DavidSant--`, 13-21): CONTEXT_COMPACTED 2× in a single session that also had 16 bash errors and a 9-call LOOP_TOOL_REPEAT. Compaction was driven by the failed-retry volume, not by genuine progress.

## Recommended fix

Target `harnessElement: skill`. Two complementary changes:

1. **Pre-emptive durable notes**: when a multi-step task is started, the agent should write key context (goal, files touched, decisions) to a durable file under `~/.pi/agent/notes/<session>.md` so it survives compaction. The `wp`/congo extension already provides scaffolding here — extend AGENTS.md to point at it for long tasks.

2. **Loop-aware compaction**: an earlier fix to tool-error-patterns (cap consecutive identical calls at 3) would also reduce token burn enough to avoid most compactions; tackle that first before adding context-management machinery.
