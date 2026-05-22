---
name: file-watching
description: Watch a markdown file for instructions and respond by appending output directly to that file. Use when the user wants a persistent loop where they write prompts into a .md file and the agent responds inline - all within a single pi session (minimising GitHub Copilot premium request billing events). Supports optional per-turn model switching for cost-tier routing.
---

# File Watching

Watch a markdown file for instructions and respond by appending output directly to that file. All tool calls (polling, processing, replying) happen inside one pi session — keeping billing events low by avoiding new user prompts for each instruction.

## Why this exists

GitHub Copilot billing charges per LLM API call, multiplied by a per-model rate. By running a persistent watch loop inside a single pi session, subsequent instructions arrive as tool call results rather than new user prompts — reducing billing events significantly for multi-turn work.

## Setup

IMPORTANT: Read the entire skill before starting. The CLI is harness-agnostic Python — it handles all file mechanics (trigger detection, reply markers, trim, git sync). Pi just calls it via `bash`.

The CLI prefix (treat as one bound unit — always use the venv Python, never bare `python`):

```bash
"C:\Users\DavidSant\effi-watch\.venv\Scripts\python.exe" -m effi_watch.cli <subcommand> [args]
```

Do **not** use `cd ... &&` before the command — bash on Windows strips backslashes from unquoted paths, causing `cd` to fail silently. Run the interpreter by its full quoted path directly.

Always use `bash` with `timeout: 610` for `cli wait` calls (so the bash timeout sits slightly above the CLI's own 600s timeout). Use `timeout: 30` for all other subcommands.

## Subcommands

| Subcommand | Purpose |
|---|---|
| `open --filepath <f>` | Register a `.md` file (writes `.gitcfg.json` sidecar, starts `git_sync.py`) |
| `wait --filepath <f> --timeout <s> --poll-interval <s>` | Block until the trigger token appears, then return the instruction |
| `append --filepath <f> --reply-from <tmp>` | Append a reply (uses `[reply-start]`/`[reply-end]` markers, trims history by default; pass `--no-trim` to disable) |
| `close --filepath <f>` | Disable git sync for the file |
| `status` | List currently-watched files |
| `route --base <f> --tier low\|med\|hi --instruction(-from) ... [--reason ...]` | Route an instruction to a tier file (used when running long-lived separate sessions per tier — see Tiered Routing) |
| `scratchpad-append --base <f> --note(-from) ...` | Append a worker note to `<f-base>.shared.md` |
| `context-pack --filepath <tier-f> [--recent-replies N] [--no-pending]` | Build a static context bundle (instruction + recent replies + shared scratchpad + manifest) |

Each command prints JSON to stdout and exits 0 on success.

## Trigger Token

The trigger token is **three consecutive `>` characters**. The user appends it to the file after writing their instruction. The watcher detects it and returns the instruction text.

**Never include the literal trigger token in a reply** — it will self-trigger the watcher. Refer to it as "the trigger token" in prose.

A valid trigger is the literal token followed only by whitespace until end of file. Inline use in prose or a code span is safe.

## Starting a Watch Session

**Invocations:**
- _"Watch `<filepath>` for my instructions"_ — Path A (existing file)
- _"Watch `<word>` for my instructions"_ or _"Start a watcher for `<word>`"_ — Path B (create file)

### Path A — filepath given

1. Run `cli open --filepath <f>`.
2. Run `cli status` to confirm the file appears. If not, retry once.
3. Enter the **Watch Loop**.

### Path B — single word given

1. Validate the word matches `^[A-Za-z0-9_-]+$`. If not, ask for a valid word and stop.
2. Resolve `cli` prefix: first 3 letters of the client name from workspace context, lowercased. If none, use `aaa`.
3. Set `repo = C:\Users\DavidSant\watchers`. If missing, clone `https://github.com/effidave/watchers.git`.
4. Run the **`new-watcher.py` setup script** (single bash call — idempotent, handles create/git/open/confirm):

```bash
"C:\Users\DavidSant\effi-watch\.venv\Scripts\python.exe" \
  "C:\Users\DavidSant\effi-watch\new-watcher.py" <prefix> <word>
```

Check the JSON output: if `confirmed: true`, proceed to the **Watch Loop**. If `confirmed: false`, retry `cli open` once manually.

> **Do not fall back to the manual multi-step approach** (write tool + git + cli open) unless `new-watcher.py` itself is missing. The script is idempotent: safe to run multiple times on the same name.

## Watch Loop

Repeat until the user explicitly ends the session:

1. Run `cli wait --filepath <f> --timeout 600 --poll-interval 5` via `bash` (`timeout: 610`).
2. Parse the JSON `found` field:
   - `found: false`, `continue: true` → call `wait` again immediately.
   - `found: true` → process `instruction`.
3. When processing an instruction:
   - Handle it as a normal chat message.
   - Optionally switch model for this turn (see **Model Switching** below).
   - Use `reply.py` to dispatch the reply in a **single bash call** (preferred — replaces the old get-time / write-temp / cli-append / rm-temp sequence):
     ```bash
     "C:\Users\DavidSant\effi-watch\.venv\Scripts\python.exe" \
       "C:\Users\DavidSant\effi-watch\reply.py" \
       --filepath <f> \
       --model-id <your-modelId> \
       --content "<reply body here>" \
       [--files "file1.py,file2.md"]
     ```
     **Where to get `<your-modelId>`:** The `inject-model-id` pi extension injects your current modelId into the system prompt at the start of every turn as: `Your modelId is "<modelId>"`. Read this value and pass it verbatim as `--model-id`. `reply.py` maps it to a display name (e.g. `claude-sonnet-4.6` → `Claude Sonnet 4.6`) via its `MODEL_DISPLAY` dict. Pass `--model "Display Name"` instead to override, or omit both flags to fall back to session-file detection.
4. Return to step 1.

When the user explicitly ends the session, run `cli close --filepath <f>`.

## Skill Directives in Instructions

Instructions delivered via `cli wait` may begin with a **`@skill: <name>`** directive on the first non-blank line. This is a deterministic way for the user (or a peer agent in A2A mode) to request that you handle the instruction by following a named skill.

### Handling rule

When the first non-blank line of an instruction matches `^@skill:\s*([A-Za-z0-9_-]+)\s*$`:

1. **Stop.** Do not interpret the rest of the instruction yet.
2. **Resolve the skill** by trying these paths in order, taking the first that exists:
   - `<cwd>/.pi/skills/<name>/SKILL.md` (project-local)
   - `~/.pi/agent/skills/<name>/SKILL.md` (global)
3. **Read the entire SKILL.md.** Skills are short and the full context matters — do not skim.
4. **Follow the skill's instructions precisely** for the rest of this turn. The skill is the source of truth for HOW to handle the instruction.
5. **Treat the instruction body** (everything after the `@skill:` line) as the skill's payload arguments. If the skill defines an argument format, parse them accordingly.

If the SKILL.md cannot be located, append a reply explaining that the skill is missing and process the rest of the instruction normally (without the skill). Do not silently ignore the directive.

If multiple `@skill:` lines appear in one instruction, honour only the first and flag the duplicates in your reply.

### Why this convention

Pi's auto-skill-invocation (matching skill descriptions against the user's task) is LLM-judgement-based and not always reliable in tool-result-driven loops like wp. The explicit `@skill:` directive removes that ambiguity: when the user or a peer wants you to definitely follow skill X, they write the directive and you definitely do.

The distinction from pi's native `/skill:<name>` slash command: `/skill:` is for interactive editor input; `@skill:` is for instructions arriving via a wp watcher file, where you cannot type into pi's editor.

### Example

A user writes to a watched file:

```
@skill: a2a-conversation

Talk to the reviewer agent at ~/watchers/reviewer.md as 'writer' with max 10 turns. Topic: economics of public DC fast charging.

>>>
```

You (the watching agent) wake up via `cli wait`, see `@skill: a2a-conversation` on line 1, read `~/.pi/agent/skills/a2a-conversation/SKILL.md`, then follow it — parsing the peer file path, your name, and the max-turns cap from the payload, and sending turn 1 to the reviewer's file with the proper envelope.

## Model Switching

Pi supports mid-session model switching via `/model` or `Ctrl+L`. This means a single watch session can route different instructions to different cost tiers **without separate sessions or tier files** — a significant simplification over the Copilot version of this skill.

### Per-turn routing (single session)

On each instruction, optionally classify complexity and switch model before processing:

| Tier | Model | Use for |
|---|---|---|
| **low** | `claude-haiku-4.5` | Mechanical tasks, single-step, well-specified |
| **med** | `claude-sonnet-4.6` | Multi-step changes, drafting, bounded review |
| **hi** | `claude-opus-4.7` | Open-ended design, ambiguous scope, long-horizon planning |

To switch: use `/model <model-id>` before processing the instruction. Switch back to a cheap model after if appropriate. The model that processes each tool-call round-trip is what gets billed.

If the instruction begins with `!low`, `!med`, or `!hi` (case-insensitive), skip classification and route to that tier verbatim (strip the prefix first).

### Multi-session tiered routing (advanced)

If you need true parallel workers (multiple files watched simultaneously by separate pi sessions), use the same tier file layout as the Copilot skill (`<base>-low.md`, `-med.md`, `-hi.md`) with `cli route` and `cli scratchpad-append`. Start each worker as a separate pi session. See the Copilot SKILL.md at `C:\Users\DavidSant\.copilot\profiles\coding\skills\file-watching\SKILL.md` for full details — the CLI interface is identical.

## Reply Format

Write the reply body to a temp file with the `write` tool, then pass it to `cli append --reply-from`. The CLI auto-wraps it with `[reply-start]` / `[reply-end]` markers — do **not** include those yourself.

```
[your response here]

_[Model Name and Version]_
_HH:MM BST/GMT, DD Mon YYYY_
_Files edited: file1.py, file2.md_
```

Rules:
- End every reply with three italic lines: model name/version (e.g. `_[Claude Haiku 4.5]_`), current London time, and files edited (omit if none).
- Never write the trigger token in a reply body.
- The `[reply-start]` / `[reply-end]` markers act as boundaries for the next instruction search.

## Trim Mode

`cli append` defaults to trim mode: only the current instruction and new reply are kept in the live file; older history moves to the daily log at `<filepath>.logs/YYYY/MM/YYYY-MM-DD.md`. Pass `--no-trim` to accumulate the full conversation in the file.

## Git Sync

`cli open` auto-launches `git_sync.py` in the background (via the effi-watch venv), which syncs the watched `.md` files in `C:\Users\DavidSant\watchers\` to the remote repo. This allows instructions to be written from any device. Activity log at `C:\Users\DavidSant\watchers\git_sync.log`.

## Troubleshooting

### `cli wait` returns early with `KeyboardInterrupt`

A known Windows quirk under load. Harmless — call `cli wait` again immediately. Any pending instruction is still in the file.

### git_sync dies / fails to start

Restart manually with the venv Python (do not use bare `python`):

```powershell
Start-Process "C:\Users\DavidSant\effi-watch\.venv\Scripts\python.exe" `
    -ArgumentList "C:\Users\DavidSant\.copilot\profiles\coding\skills\file-watching\git_sync.py" `
    -WindowStyle Hidden
Start-Sleep -Seconds 2
Get-Content "C:\Users\DavidSant\watchers\git_sync.pid"
```

### git repo stuck in rebase state

```powershell
git -C C:\Users\DavidSant\watchers rebase --abort
git -C C:\Users\DavidSant\watchers push --force-with-lease origin HEAD:main
```

### Removing test files

```powershell
Remove-Item -Recurse -Force C:\Users\DavidSant\watchers\<name>.md*
```

The glob matches the `.logs` sibling directory — always use `-Recurse -Force` to avoid a Y/N hang.

### Cold-start latency

Each CLI invocation spawns a fresh Python process (~150–300 ms on Windows). Negligible at 5–60 s poll intervals.

## Not Yet Ported

The following features from the Copilot skill depend on `runSubagent`, which is not available as a built-in in pi:

- **Outcome loop** (draft/grade/revise with a separate grader subagent)
- **Per-turn subagent workers** (fresh subagent per instruction, thin orchestrator)
- **Fully parallel watcher orchestration** (dispatching multiple watchers from one session)

These can be addressed via a pi extension if needed. For now, use separate pi sessions for parallel watchers.
