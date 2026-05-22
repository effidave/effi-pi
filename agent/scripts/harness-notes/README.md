# Harness Notes -- Workflow Documentation

A `pi -p` one-shot role that consolidates harness improvement signals from recent pi session JSONL files into structured notes at `~/.pi/agent/harness-notes/`.

Relies on the `pi-log-analyst` extension for per-session signal detection. This role synthesises those signals across N sessions into durable, deduplicated area notes.

---

## Prerequisites

- pi installed with role-switcher extension (auto-loaded from `~/.pi/agent/extensions/`)
- `pi-log-analyst` extension at `~/.pi/agent/extensions/pi-log-analyst/index.ts`
- pi session files at `C:/Users/DavidSant/.pi/agent/sessions/`

No init script needed. The role creates `~/.pi/agent/harness-notes/runs/` and `~/.pi/agent/locks/` on first run.

---

## Running a consolidation

```bash
pi -p --no-session \
  --role consolidate-harness \
  --extension "C:/Users/DavidSant/.pi/agent/extensions/pi-log-analyst/index.ts" \
  "consolidate harness notes from last 20 sessions"
```

The `--extension pi-log-analyst` flag is required. Without it, the `analyse_session_log` tool is not available and the role will fail in Phase 2.

First run: processes all available sessions (no lock file). Subsequent runs: processes only sessions newer than the lock file, capped at 20 most recent.

Minimum 3 new sessions required. If fewer exist, the role exits early with a message.

---

## Output structure

```
~/.pi/agent/harness-notes/
  index.md                      -- flat index, one row per area slug
  <slug>.md                     -- per-area note (Pattern / Evidence / Recommended fix)
  contradictions.md             -- pairs of area notes with opposing recommendations
  proposed-slugs.md             -- slugs proposed by the role for David to promote
  runs/
    YYYY-MM-DD-HHMM.md          -- audit log per run

~/.pi/agent/locks/
  consolidate-harness.lock      -- PID + mtime = newest processed session
```

---

## Area slug taxonomy

| Slug | What it covers |
|---|---|
| `tool-error-patterns` | Tool failures, bash errors, loop stalls, repeated tool calls |
| `context-management` | Context window hits, compaction events, stop-reason-length |
| `billing-efficiency` | High-cost sessions, unnecessary turns, expensive loops |
| `reasoning-quality` | Thinking mode off, poor reasoning traces |
| `path-handling` | Windows path translation bugs, /tmp vs AppData, tilde expansion |
| `extension-api-usage` | Wrong pi API usage, type errors, undocumented API calls |
| `state-persistence` | State lost across sessions, missing appendEntry calls |
| `test-coverage` | Extension code lacking tests, no smoke test |
| `skill-discovery` | Skills not invoked when they should be |
| `tool-output-handling` | Tool output not parsed, acted on, or bounded correctly |
| `misc` | Catch-all for signals not fitting other slugs |

New slugs proposed by the role appear in `proposed-slugs.md`. David promotes them to the taxonomy by adding a row to this table and updating the role's mapping table.

---

## Reviewing the output

After a run:

1. Read `index.md` for a summary of all known harness deficiencies.
2. Open specific `<slug>.md` files for pattern details and recommended fixes.
3. Check `contradictions.md` if present -- opposing recommendations need a human decision.
4. Review `proposed-slugs.md` and promote any valid new slugs.

To act on a finding: make the recommended change manually (edit extension code, update AGENTS.md, add a skill, etc.). The consolidation role never touches extension files or AGENTS.md.

---

## Lock file mechanics

The lock file at `~/.pi/agent/locks/consolidate-harness.lock` has two roles:
- **Content**: PID of the running consolidation (for stale-lock detection)
- **Mtime**: mtime of the NEWEST processed session file (for incremental filtering)

**Critical**: the lock mtime is set to the newest processed session's mtime, NOT the current clock time. This ensures sessions from the current batch are correctly excluded from the next run without accidentally excluding newer sessions that arrive while this run is in progress.

If a run fails mid-write, the lock is NOT updated. Re-running is safe (idempotent): partial area files may be overwritten, and the run audit log will have a new entry.

Stale lock detection: if `mtime > 1 hour ago` AND `PID in lock file is not a running process`, the lock is treated as stale and ignored.

---

## Reviewing run history

Each consolidation writes an audit log to `runs/YYYY-MM-DD-HHMM.md` showing:
- Which sessions were processed (with cwd-slug and date)
- Which signals were found (kind + severity only; no full bodies)
- Which area files were created vs updated

This lets David see what changed without re-running.

---

## Integration with UC1b (turn-scorer)

The `turn-scorer` extension writes per-turn flag files to `~/.pi/agent/harness-notes/flagged-turns/` in real time. The consolidation role reads these in Phase 2 (Step 0, before per-session JSONL analysis) and includes the flagged-turn signals as additional evidence. After a successful run, processed flag files are moved to `flagged-turns/consumed/YYYY-MM-DD/` so they aren't re-counted.

See `~/.pi/agent/extensions/turn-scorer/README.md` for the flag file format.

---

## Known limitations (v0.1)

- **Manual trigger only.** No automated time-gate or session-count trigger. V0.2 will add these.
- **Cross-project pool.** All sessions from all CWDs are processed together. V0.2 adds `--cwd <slug>` scoping.
- **Manual AGENTS.md promotion.** The role flags patterns; David decides what to add to AGENTS.md. V0.2: `/promote-to-agents <slug>` command.
- **No parser unit tests.** The role uses LLM reasoning to parse signal output and lock file mtimes. Deterministic parser helpers are deferred to v0.2.
- **Lock mtime and touch -r.** The `touch -r <ref-file>` approach works on Windows Git Bash but may require `--no-create` on some platforms. If it fails, the lock will use current time as a fallback -- the next run will re-process more sessions than necessary but will not miss any.

---

## v0.2 roadmap

- Automated trigger on N new sessions (event-count gate)
- `--cwd <slug>` flag for project-scoped consolidation
- `/promote-to-agents <slug>` command (appends condensed area note to AGENTS.md with human review)
- Deterministic pure-function parser for lock file mtime and signal output (with tests)
- UC1b (real-time harness improvement): flag-at-end-of-turn pattern based on UC1a's taxonomy
