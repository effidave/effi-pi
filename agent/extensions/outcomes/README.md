# pi-outcomes

A pi extension that replicates Anthropic's [Claude Managed Agents Outcomes](https://platform.claude.com/docs/en/managed-agents/define-outcomes) feature within a single pi session. The agent alternates between **writer** and **grader** roles, looping until a rubric passes or the iteration cap is reached.

Context filtering enforces grader independence: the grader's context window is stripped of writer tool calls before each LLM call. The rubric is embedded at run start and never surfaced to the writer.

---

## What it does

1. **Writer phase**: the writer produces an artifact (a file on disk) from a task description. It has no access to the rubric.
2. **Grader phase**: the grader reads the artifact and the embedded rubric, evaluates each criterion independently, and writes a structured findings file.
3. **Loop decision**: if the grader returns `needs_revision`, the writer retries with the feedback. If the grader returns `satisfied`, or the iteration cap is hit, the loop terminates and writes `outcome.json`.

All of this happens inside a single pi session turn — compatible with the wp watcher loop's billing model (one user prompt → many tool round-trips).

---

## Install

Place the extension directory at `~/.pi/agent/extensions/outcomes/`.

Load it in pi:

```bash
pi --extension ~/.pi/agent/extensions/outcomes/index.ts
```

Or register permanently in `~/.pi/agent/settings.json`:

```json
{
  "extensions": ["~/.pi/agent/extensions/outcomes/index.ts"]
}
```

---

## Usage

The agent drives the loop by calling the five tools below. Start by giving the agent a task:

> "Run an outcome. Task: write a one-page brief on EV charging economics. Rubric: ./rubric.md. Artifact: ./outcomes/brief.md."

The agent calls `outcome_start`, then alternates between calling `outcome_writer_complete` and `outcome_grader_complete` until done.

### Slash command

`/outcome` — shows the status of the active run (phase, iteration, elapsed time).

---

## Tool surface

| Tool | Purpose |
|---|---|
| `outcome_start` | Begin a run. Pass `taskDescription`, `rubricPath`, `artifactPath`, and optional `config`. |
| `outcome_writer_complete` | Writer signals artifact is ready. Extension validates the file and transitions to grader phase. |
| `outcome_grader_complete` | Grader signals findings are written. Extension reads the findings file and drives pass/fail/retry. |
| `outcome_abort` | Cancel an active run cleanly. Writes `outcome.json` with `verdict: aborted`. |
| `outcome_status` | Read-only status: phase, iteration, turn counts, elapsed time. |

### `outcome_start` config options

```json
{
  "maxIterations": 3,
  "maxWriterTurns": 15,
  "maxGraderTurns": 25,
  "maxSecondsPerPhase": 600
}
```

Defaults shown. `maxIterations` is capped at 20.

---

## Rubric file format

A plain markdown file. Write it to disk before calling `outcome_start`. The extension reads it and embeds it inline in the grader briefing — the writer never knows the path.

**Effective rubrics (from the CMA cookbook):**
- Make each criterion checkable with concrete evidence (not "covers demand charges" — "states a $/kW figure or % of opex")
- Make the grader earn `satisfied` — require it to produce evidence, not just skim
- Describe the goal, not the steps
- Anticipate writer shortcuts ("do NOT corroborate via mirrors or search snippets")
- Mandate the feedback format (one-line scoreboard + bullet per failure)
- Tell the grader what to ignore (style nits, out-of-scope issues)

Rubrics longer than ~50KB are truncated with a warning. Split very large rubrics into focused files.

---

## Findings file format

The grader must write a findings file with YAML frontmatter before calling `outcome_grader_complete`. The extension parses the frontmatter to determine the verdict — the prose body is for human review.

```markdown
---
verdict: needs_revision
iteration: 0
criteria_results:
  - id: demand_charges
    status: needs_revision
    feedback: "No $/kW figure found. The brief describes demand charges qualitatively only."
  - id: capex_range
    status: satisfied
---

Coverage 6/7. Citations 5/6 verified.

- Item 2 (Demand charges): brief states demand charges are "the single largest operational wildcard" but never quantifies them as $/kW or % of opex as required.
```

Findings files are written to `<outDir>/findings_N.md` (one per iteration: `findings_0.md`, `findings_1.md`, …).

---

## Output directory layout

```
<ctx.cwd>/outcomes/<run-id>/
  findings_0.md    ← grader pass 0
  findings_1.md    ← grader pass 1 (if needed)
  ...
  outcome.json     ← written on completion: { verdict, iterations, run, completedAt }
```

The artifact lives wherever the user specified in `artifactPath` — it is NOT copied into the outcomes directory.

---

## Status chip

When a run is active, the footer shows:

```
outcome:#<8-char-id> writing 2/3
```

Updated on every phase transition. Cleared on completion or abort.

---

## Coexistence

**With wp**: outcomes runs inside a wp watcher session naturally. One `cli wait found:true` instruction can kick off an entire outcome loop as tool round-trips within a single billing turn.

**With congo**: independent. Congo manages the watcher's own context; outcomes manages writer/grader phase isolation within the run. They don't interfere.

**With role-switcher**: independent. Role-switcher swaps named configurations per user command. Outcomes drives phase transitions internally via tool results, not via `/role`. Don't use both simultaneously for the same task.

---

## Known limitations

**Writer rubric-blindness is soft (single-session constraint).** The rubric path is never given to the writer, but the writer has read access to all files on disk. A determined writer (or a hallucinating one) could search for rubric files. True isolation requires separate context windows (CMA's approach). This is a conscious design trade-off for single-session billing efficiency.

**Grader independence is harness-enforced**, not platform-enforced. The `context` event filter strips writer tool calls from the grader's view. If the filter has a bug, the grader gets contaminated context. The filter is unit-tested across multiple scenarios including pair-orphan prevention.

**Pre-existing artifact files.** The `outcome_writer_complete` tool validates that the artifact's mtime is newer than the phase start time. If the writer fails to overwrite the artifact (writes to the wrong path, then calls the tool), it will get an error. The writer must overwrite the exact path specified in `outcome_start`.

**Per-iteration findings naming.** Findings files are named `findings_0.md`, `findings_1.md`, etc. They accumulate in the output directory — one per iteration. They are not automatically cleaned up.

---

## Smoke-test recipe

1. Write a rubric file:
   ```bash
   echo "# Rubric\n\n1. Coverage: the artifact must be at least 100 words." > ./rubric.md
   ```

2. Start pi with the extension loaded. Send the instruction via watcher:
   > "Run an outcome. Task: write a 150-word paragraph on solar panel efficiency. Rubric: ./rubric.md. Artifact: ./outcome-test/brief.md."

3. Watch for: `outcome_start` tool call → status chip appears → writer phase starts.

4. Verify: after writer completes, status chip changes from `writing 1/N` to `grading 1/N`.

5. Verify: `<outDir>/findings_0.md` is written with valid YAML frontmatter containing `verdict`.

6. On pass: `outcome.json` written with `verdict: satisfied`. Status chip clears.

7. Abort test: while a run is active, have the agent call `outcome_abort(reason: "test")`. Verify `outcome.json` has `verdict: aborted`.

---

## Acknowledgements

Architecture derived from Anthropic's [CMA Outcomes cookbook](https://platform.claude.com/cookbook/managed-agents-cma-verify-with-outcome-grader). Context filter pattern inspired by the congo extension in `~/.pi/agent/extensions/wp/congo.ts`.
