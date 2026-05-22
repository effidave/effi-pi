---
areaSlug: reasoning-quality
signalKind: reasoning-quality
severity: medium
sessionCount: 1
lastUpdatedAt: 2026-05-19T07:30:00Z
---

## Pattern

When thinking is set to `off` (e.g. via cost-tier routing to a small model like `gpt-4o` or `claude-haiku-4.5`), subsequent tool failures correlate with the missing reasoning step. The analyser flags `THINKING_OFF` only when an `ERR_*` follows the thinking-level change, which is a useful causal hint.

## Evidence

- 2026-05-19 (`--C--Users-DavidSant--`, 06-57): thinking turned off, MODEL_SWITCH to `gpt-4o` then `claude-haiku-4.5`, ERR_TOOL_FAILURE on bash followed.

## Recommended fix

Target `harnessElement: skill` (file-watching cost-tier routing + role-switcher):

- When a per-turn model switch lands on a small/cheap model for a task that includes tool use, leave thinking at least at `low` rather than `off`. Document this in the file-watching skill's "model switching" section and in roles.json comments. The marginal token cost of low thinking is small compared to the cost of a 5-call retry loop caused by a tool-input mistake.
