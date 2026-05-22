---
areaSlug: tool-error-patterns
signalKind: tool-resilience / loop-recovery
severity: high
sessionCount: 14
lastUpdatedAt: 2026-05-19T07:30:00Z
---

## Pattern

Across recent sessions on this machine, `bash` and `edit` tool calls fail frequently and the agent often retries the identical call (LOOP_TOOL_REPEAT) instead of inspecting the error and varying its approach. Three concrete failure modes dominate:

1. **bash failures** — exit-non-zero from missing paths (`find: '...': No such file or directory`), empty output with exit 1, and shell timeouts (e.g. `wp_send` long-polling for 600s and returning `isError=true` even when the inner payload says `success: true`).
2. **edit failures** — `oldText` not found or non-unique; the agent retries with the same or slightly mutated text rather than re-`read`ing the file first.
3. **stopReason=error** — `No API key for provider: github-copilot` and `401 IDE token expired: unauthorized: token expired` aborting the assistant turn. The model has no signal to surface this to the user vs. retry blindly.

The downstream symptom is multi-turn stalls (LOOP_STALL) and 6–30× repeated identical bash calls.

## Evidence

- 2026-05-15 (`--C--Users-DavidSant--`, 08-33): 11× ERR_TOOL_FAILURE on `bash`+`edit`, 3× LOOP_TOOL_REPEAT (up to 4 identical calls), 1× ERR_STOP_REASON_ERROR (`terminated`).
- 2026-05-15 (`--C--Users-DavidSant--`, 08-34): 2× bash error + 3× LOOP_STALL (4 unproductive turns each).
- 2026-05-15 (`--C--Users-DavidSant--`, 12-56): LOOP_TOOL_REPEAT 4×.
- 2026-05-15 (`--C--Users-DavidSant--`, 13-35): bash error.
- 2026-05-18 (`--C--Users-DavidSant--`, 13-02 … 13-21): three sessions in this window — one with 21 signals (16 bash errors + 1 edit error + LOOP_TOOL_REPEAT of 9 consecutive identical calls + 2 ERR_STOP_REASON_ERROR for `No API key` and `401 token expired`), one with 21 signals dominated by 6× edit-tool failures (`oldText` mismatches).
- 2026-05-18 (`--C--Users-DavidSant--`, 13-05): read+bash failures.
- 2026-05-18 (`--C--Users-DavidSant--`, 13-21, alt branch): LOOP_TOOL_REPEAT 3×.
- 2026-05-18 (`--C--Users-DavidSant--`, 14-11): 6× bash error, 5× LOOP_TOOL_REPEAT (one with 30 identical calls), 1 read error.
- 2026-05-18 (`--C--Users-DavidSant--`, 16-57): 2 bash errors + 6× LOOP_TOOL_REPEAT.
- 2026-05-18 (`--C--Users-DavidSant--`, 19-04): 13 ERR_TOOL_FAILURE (bash/edit/read), 5 LOOP_TOOL_REPEAT (max 10 identical), 1 ERR_STOP_REASON_ERROR (`401 token expired`).
- 2026-05-18 (`--C--Users-DavidSant--`, 20-27): 3 bash errors.
- 2026-05-19 (`--C--Users-DavidSant--`, 06-57a): 1 bash error + THINKING_OFF (see reasoning-quality.md).
- 2026-05-19 (`--C--Users-DavidSant--`, 06-57b): 1 wp_send error (long-poll timeout returning `isError=true` despite `success:true` payload).

## Recommended fix

Target `harnessElement: skill` and `AGENTS.md`. Three concrete additions:

1. **Tool-failure recovery rule (AGENTS.md, top-level)**: "When a tool call returns an error, do NOT immediately re-issue the same call. First read the error text; then either (a) fix the input (most common: path quoting, oldText not unique, file moved), (b) switch tool (e.g. `find`→`ls`, `edit`→`read`+`write`), or (c) surface the underlying error to the user (especially auth/token/network)." This addresses ERR_TOOL_FAILURE + LOOP_TOOL_REPEAT together.

2. **Edit-specific guidance**: when `edit` fails with `oldText` not found/not unique, re-`read` the file at the relevant offset before retrying; do not paraphrase the search string. Already partially in the system prompt — strengthen it.

3. **Auth-error escape hatch**: when `stopReason=error` is `No API key for provider:` or `401 ... token expired`, the model has no way to retry productively. Add to AGENTS.md or the role-switcher/billing-footer skill: "If a turn errors with token expiry, stop and tell the user; do not silently continue." Consider whether the harness itself should retry once after token refresh.

4. **wp_send long-poll**: the file-watching skill's `wp_send` long-poll returns `isError=true` when no user reply arrives within ~600s, even though the JSON body indicates a benign `silent_loop`. The skill should either (a) not set `isError` for the silent-loop case, or (b) document the case so the agent learns to parse the payload before treating it as a failure. Currently it pollutes the error-signal counts and triggers LOOP_TOOL_REPEAT.
