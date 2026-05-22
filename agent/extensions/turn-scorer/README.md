# turn-scorer — per-turn harness quality scorer

A pi extension that monitors every completed LLM turn for quality signals. When a turn meets the flag threshold, it writes a structured flag file to `~/.pi/agent/harness-notes/flagged-turns/` and updates the footer status chip.

Flag files feed into UC1a's `consolidate-harness` role on the next batch run, adding turn-level evidence to the per-area notes.

---

## Install

The extension is at `~/.pi/agent/extensions/turn-scorer/index.ts`. Pi auto-loads all extensions in `~/.pi/agent/extensions/` on startup. No additional installation needed.

---

## Detection rules (v0.1)

All default detection rules are labelled **FYI** in the source — they surface observable signals without blocking or controlling agent behaviour.

| Signal | Trigger | Base severity | DAL | Evidence |
|---|---|---|---|---|
| `stop-reason-error` | `event.message.stopReason === "error"` | high | FYI | [session log:199](C:/Users/DavidSant/.pi/agent/sessions/--C--Users-DavidSant--/2026-05-19T06-57-45-597Z_019e3f06-b87d-72ba-b9c1-083c45f377ff.jsonl) |
| `tool-failure` | Any `toolResult.isError === true` | medium (1-2), high (3+) | FYI | [session log:40](C:/Users/DavidSant/.pi/agent/sessions/--C--Users-DavidSant--/2026-05-14T17-04-18-326Z_019e2772-3b95-751b-847b-0da75afe7d02.jsonl) |
| `loop-repeat` | Same tool calls as previous turn | medium | FYI | [session log:31](C:/Users/DavidSant/.pi/agent/sessions/--C--Users-DavidSant--/2026-05-14T17-04-18-326Z_019e2772-3b95-751b-847b-0da75afe7d02.jsonl) |

**Escalation**: severities escalate within a session. First occurrence = base severity. Second = medium (minimum). Third+ = high. This suppresses noise from transient one-off errors while surfacing genuine patterns.

---

## MHP DAL Summary

All harness elements in this extension are labelled **FYI**:

- The `--score-turns` flag is FYI: it makes a disable affordance available but imposes nothing.
- The `session_start` setup is FYI: it initialises scoring infrastructure and surfaces a status chip.
- The `turn_end` detection rules are FYI: they surface observable session signals in the footer and flag files. They do not block, modify, or constrain any agent action.
- The `session_shutdown` handler is FYI: it clears a stale status chip.

No element meets the threshold for **Good practice** (encouraging) or **Rules** (controlling) because nothing in this extension constrains or directs agent behaviour — it is purely observational.

---

## Controlling the scorer

The scorer is active by default in all pi sessions. To disable for a specific invocation (e.g. pi -p consolidation runs):

```bash
pi -p --no-score-turns --role consolidate-harness ...
```

---

## Output

### Status chip

The footer shows `scorer: N flagged` when any turns have been flagged in the current session. Color is orange (warning) for medium severity, red (error) for high severity.

### Notifications

A notification toast appears when a turn is flagged at `high` severity so it is visible without checking the footer chip.

### Flag files

Each flagged turn writes one file:

```
~/.pi/agent/harness-notes/flagged-turns/
  <sessionId>-turn-<N>.md
```

Format:
```yaml
---
schemaVersion: 1
sessionId: <uuid or pid-<n>-<iso> for --no-session mode>
turnIndex: <N>
timestamp: <ISO UTC>
severity: high
signals:
  - kind: stop-reason-error
    severity: high
    detail: "stopReason=error"
  - kind: tool-failure
    severity: high
    count: 3
    detail: "3 tool errors"
---

Turn 12 flagged.
Tool calls this turn: bash, bash, bash, edit.
Stop reason: error.
Signals: stop-reason-error(high), tool-failure(high).
```

---

## Integration with UC1a (consolidate-harness)

The `consolidate-harness` role reads `flagged-turns/` in Phase 2 (Gather), alongside full session JSONL files. After processing, it moves consumed flag files to `flagged-turns/consumed/YYYY-MM-DD/` so they aren't re-counted on the next run.

---

## Known limitations (v0.1)

- **No THINKING_OFF detection**: requires knowing the session's thinking level; overkill for single-turn inline scoring.
- **No COST_HIGH detection**: cumulative cost is owned by the billing-footer extension.
- **Loop-repeat is in-process only**: the comparison between consecutive turns is in module-level memory and resets on session reload. UC1a's full-session analysis catches multi-session loop patterns.
- **No mid-flight intervention**: flags are informational only. David decides whether to intervene.

---

## v0.2 roadmap

- Import `runDetectors` from pi-log-analyst directly (replaces inline rules with the full signal library)
- THINKING_OFF and COST_HIGH detection (pending evidence for elevated DAL)
- Mid-flight interruption option (flag + prompt the user to intervene; requires observed failure evidence to justify escalation above FYI)
- Cross-session escalation (UC1a handles this in v0.1)
