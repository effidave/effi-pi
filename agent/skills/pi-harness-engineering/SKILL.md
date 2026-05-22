---
name: pi-harness-engineering
description: Verify that changes to the pi harness (extensions, system prompts, configurations) actually work by spawning new pi processes in print mode. Use when modifying pi's extension system, system prompt, or core configuration to check that your changes load and behave correctly without losing the current session's context.
---

# Pi Harness Engineering

When you modify the pi harness — whether adding an extension, editing the system prompt, updating core config, or changing tool definitions — **you must verify that your changes actually work**. This skill provides the pattern for doing so.

## The Problem

Pi's harness is loaded at session startup. Once your session is running, changing files like `~/.pi/agent/extensions/my-extension/index.js` or `~/.pi/agent/system-prompt.md` won't affect your current session. You can't just `restart` or `reload` without losing your context.

**Anti-pattern:** Edit a file (e.g., an extension or system prompt), tell the user "I've made the change," and move on without checking that it works.

**Solution:** After making harness edits, spawn a separate pi process in **print mode** to verify the change without disrupting your current session.

**Specifying the model in a pi process spawned for testing purposes** Use the `--model` flag to specify the intended model for the spawned process.  This should match the model you intend to use in production.  Where there could be a range of models using this featue, use the lowest capability model that supports the feature to ensure compatibility.


## Verification Patterns

### Pattern 1: Verify an Extension Loads

When you create or modify an extension (e.g., at `~/.pi/agent/extensions/my-extension/index.js`), spawn a new pi process with `--print` to check that:
1. The extension file is syntactically valid (parses and loads)
2. The extension metadata is correct (name, description, triggers, etc.)
3. No initialization errors occur

Start with the simplest verification — just load pi in print mode and see if it starts without errors:

```bash
pi --print --no-session "Check if extensions loaded"
```

Or if you want to suppress the intro and focus on system output:

```bash
pi --print --no-session --verbose 2>&1 | head -100
```

Look for:
- No parse or syntax errors on startup
- Extension name appears in the startup verbose output
- No warnings about missing files or bad metadata
- The session initializes cleanly (model loaded, tools ready)

If the output shows errors, return to the code and debug. Re-run the verify command after each fix.

### Pattern 2: Verify System Prompt or Tool Guidelines Changed

When you modify `~/.pi/agent/system-prompt.md` or edit built-in tool guidelines (e.g., via an extension that overrides `edit`'s prompt guidelines), spawn a fresh pi process and inspect the system message. There is no direct way to dump the system prompt from the CLI, but you can:

1. **Read the system prompt file directly** (if you modified a file):
```bash
cat ~/.pi/agent/system-prompt.md | head -100
```

2. **Use the SDK or RPC mode** to query the system prompt programmatically:
```bash
pi --mode rpc --no-session << 'EOF'
{"action": "get_system_prompt"}
EOF
```

3. **Observe startup verbosity** with a test prompt:
```bash
pi --print --verbose --no-session "Summarize your current system prompt" 2>&1 | grep -i "system\|guideline" | head -20
```

Look for:
- Your new guideline text appearing in the system prompt file (if you edited a file directly)
- No syntax errors or incomplete sections
- Proper markdown formatting (no mangled quotes or escape sequences)
- The extension successfully overriding tool guidelines (test the affected tool manually)

### Pattern 3: Verify a Config Change

When you update `~/.pi/agent/config.json` (e.g., enabling/disabling extensions, changing themes, or adjusting settings), verify the config loads correctly:

1. **Read the config file directly**:
```bash
cat ~/.pi/agent/config.json | jq '.extensions // .settings // empty'
```

2. **Test by starting pi and observing startup behavior**:
```bash
pi --verbose --print --no-session "test" 2>&1 | head -50
```

Look for:
- No JSON parse errors when reading the config
- Extensions/settings you modified are listed in the verbose startup output
- No warnings about invalid config keys
- Pi starts cleanly without falling back to defaults (unless intentional)

## Verification Workflow

After making a harness edit:

1. **Write and save your changes** to the relevant file(s). For extensions and system prompts, ensure the file is properly formatted (valid TypeScript, valid Markdown, etc.).
2. **Spawn a verification process** using one of the patterns above. Start with the simplest: `pi --print --no-session "test" 2>&1 | head -50` to see if pi loads cleanly.
3. **Inspect the output** for correctness:
   - Do you see parse errors or warnings?
   - Does the output mention your extension or config change?
   - Does pi initialize without crashing?
4. **If correct:** Report success and return to your main task.
5. **If incorrect or missing:**
   - Debug the issue (syntax error, wrong path, typo, etc.)
   - Re-edit the file
   - Re-run the verify command
   - Repeat until correct

## Session Cleanup

When running pi in `--no-session` mode (ephemeral), no session file is created, so there's nothing to clean up. This is ideal for quick verification. If you do create named sessions for testing, you can remove them:

```bash
rm ~/.pi/agent/sessions/harness-verify-*.jsonl
```

## Why This Pattern

- **Non-destructive:** Your current session and its context are never interrupted.
- **Real verification:** You're testing the actual harness that will load in the user's next session, not a mock or simulated state.
- **Fast:** Using `--print --no-session` mode means no session file is written, so verification is nearly instant.
- **Rapid iteration:** Spawn → check → fix → spawn → check is fast enough for iterative debugging.
- **Direct inspection:** You can read config files directly (`cat ~/.pi/agent/config.json`) or check output from fresh pi processes, removing ambiguity about whether changes loaded.

## Examples

### Example: Add a New Extension

You create `~/.pi/agent/extensions/my-linter/index.ts` and update `~/.pi/agent/config.json` to enable it.

Verify:
```bash
pi --verbose --print --no-session "test" 2>&1 | grep -i "my-linter\|extension"
```

Expected: `my-linter` is mentioned in the extension discovery output, or "Loading extension: my-linter" appears. No errors about missing files or parse failures.

### Example: Update Tool Guidelines via Extension

You create an extension at `~/.pi/agent/extensions/override-edit/index.ts` that overrides the built-in `edit` tool's guidelines.

Verify:
```bash
pi --print --no-session "Describe the guidelines for the edit tool" 2>&1 | head -50
```

Expected: The model's response should reflect your modified guidelines. If unsure, test the `edit` tool directly in a session to see if it behaves according to your new guidelines.

### Example: Change System Prompt

You update `~/.pi/agent/system-prompt.md` to add a new instruction for handling errors.

Verify:
```bash
cat ~/.pi/agent/system-prompt.md | grep -i "error" | head -5
```

Expected: Your error-handling instruction appears. Formatting is correct (no mangled markdown). Then start a session and test: the model should follow your new error-handling instruction in practice.

## Troubleshooting

### Pi Command Fails to Start

- **Unrecognized options error:** Check that you're using the correct CLI flags. Use `pi --help` to see the current available options. The skill examples may need updating if pi's CLI changed.
- **Module not found / parse error in extension:** The extension file has a syntax error (bad TypeScript, missing dependencies). Check the error output and fix the code.
- **Config.json is invalid:** Ensure `~/.pi/agent/config.json` is valid JSON. Check with `cat ~/.pi/agent/config.json | jq`.

### Extension Not Appearing in Startup

- **Extension not enabled in config:** Check `cat ~/.pi/agent/config.json` to see if the extension is listed under `extensions` and not disabled.
- **File in wrong directory:** Extensions must be in `~/.pi/agent/extensions/<name>/`. If you created it elsewhere, move it.
- **Filename wrong:** For TypeScript extensions, use `index.ts`, not `index.js`.

### Changes Not Taking Effect

- **File not saved:** Verify the file was actually written by reading it: `cat ~/.pi/agent/system-prompt.md | head -5`.
- **Wrong file edited:** Check which system prompt file pi is loading: `cat ~/.pi/agent/system-prompt.md` vs `.pi/system-prompt.md` (project-local can override global).
- **Git sync conflicts:** If syncing via git, check for merge conflicts: `git -C ~/.pi/agent log --oneline -3`.

### Verification Output Unclear

- **Too much output:** Pipe through `head -50` or `grep` to focus on relevant lines.
- **JSON parsing in config:** Use `jq` to pretty-print: `cat ~/.pi/agent/config.json | jq`.
- **Need to see more detail:** Use `--verbose` flag for more startup information: `pi --verbose --print --no-session "test" 2>&1`.

## See Also

- Pi documentation: `~/.pi/agent/AGENTS.md` (environment and config paths)
- Extensions guide: Pi SDK extensions documentation
- System prompt customization: `~/.pi/agent/system-prompt.md`
