# pi-role-switcher

An in-session `/role <name>` command for [pi](https://github.com/earendil-works/pi-coding-agent) that swaps system prompt, tool set, model, and thinking level atomically. Designed for switching between named "roles" — for example a coding harness and a legal-contract-review harness — without leaving the session.

Forked from `@earendil-works/pi-coding-agent`'s `examples/extensions/preset.ts` (Apache-2.0).

---

## Usage

| Command | Effect |
|---|---|
| `/role` | Open interactive picker |
| `/role <name>` | Switch to named role |
| `/role off` | Clear role, restore defaults |
| `Ctrl+Shift+R` | Cycle roles |
| `pi --role <name>` | Start session with role active |

## What it does

- `/role <name>` — activates the `<name>` role, model, thinking-level and tool set. 
- A footer status chip (`role:legal`) shows the active role at all times.

---

## Install

Place the extension directory at `~/.pi/agent/extensions/role-switcher/` (already done if you're reading this from there).

Load it in pi:

```bash
pi --extension ~/.pi/agent/extensions/role-switcher/index.ts
```

Or register it permanently in `~/.pi/agent/settings.json`:

```json
{
  "extensions": ["~/.pi/agent/extensions/role-switcher/index.ts"]
}
```

---

## Config format

Roles are defined in `~/.pi/agent/roles.json` (global) and/or `.pi/roles.json` (project-local). Project-local roles override global roles with the same name.

Copy `roles.example.json` from this directory as a starting point:

```bash
cp ~/.pi/agent/extensions/role-switcher/roles.example.json ~/.pi/agent/roles.json
```

### Schema

```typescript
interface Role {
  provider?: string;          // e.g. "anthropic"
  model?: string;             // e.g. "claude-opus-4.7" — requires provider
  thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh";
  tools?: string[];           // tool names to enable (replaces active set); omit = leave intact
  instructions?: string;      // inline system-prompt text
  instructionsFile?: string;  // path to a .md file; supports ~/, absolute, or relative to roles.json
  // v0.2 (accepted now, wired later):
  extensions?: string[];      // extension names whose custom tools should also be included
}
```

**`tools`**: if omitted, the active tool set is left unchanged when the role activates. If present, it replaces the active tool set. On `/role off`, the original tool set (snapshotted at first activation) is fully restored — the restore does not hardcode any tool list.

**`instructionsFile`**: path to a plain `.md` file whose body becomes the role's system-prompt addition. Three forms accepted:
- **`~/...`** — expanded against your home directory.
- **Absolute path** — used as-is.
- **Relative path** — resolved against the directory containing the `roles.json` file.

If both `instructions` and `instructionsFile` are set, `instructionsFile` wins.

### Example

```json
{
  "code": {
    "model": "claude-sonnet-4.6",
    "thinkingLevel": "medium",
    "instructionsFile": "~/.pi/agent/extensions/role-switcher/roles/code.md"
  },
  "legal": {
    "provider": "anthropic",
    "model": "claude-opus-4.7",
    "thinkingLevel": "high",
    "tools": ["read", "grep", "find", "ls"],
    "instructionsFile": "~/.pi/agent/extensions/role-switcher/roles/legal.md"
  }
}
```

---

## Session persistence

- The active role is persisted across session restarts. 
- To start fresh, run `/role off` before ending the session, or pass a different `--role` flag.

---
