# Changelog

## 0.1.0 — 2026-05-19

Initial release.

- Five tools: `outcome_start`, `outcome_writer_complete`, `outcome_grader_complete`, `outcome_abort`, `outcome_status`.
- Writer→grader loop with rubric-based self-verification. Grader independence enforced via context filter (filter.ts).
- Rubric content embedded at `outcome_start` time — writer never receives the rubric path (P2).
- Findings file mandatory on `outcome_grader_complete` (P3). Parse failure retried up to 3 times before abort.
- Per-phase turn limits (writer=15, grader=25 defaults) and wall-clock backstop (600s default) (P1, S3).
- Footer status chip: `outcome:#<8-char-id> writing 2/5` (P4).
- Concurrent-outcome guard: `outcome_start` rejects if a run is already active (P5).
- `outcome_abort` tool for explicit cancellation (S2).
- Artifact validation in `outcome_writer_complete`: file exists, non-empty, mtime > phase start (S1).
- Boundary reconciliation on `session_start`: stale entry IDs → reset to idle, notify user (S4).
- All output under `<ctx.cwd>/outcomes/<run.id>/` (findings_N.md, outcome.json).
- 53 pure-function tests (no pi runtime required).
- Known gap vs. CMA: writer rubric-blindness is enforced by design (path not surfaced), not by harness. Grader independence is harness-enforced via context filter.
