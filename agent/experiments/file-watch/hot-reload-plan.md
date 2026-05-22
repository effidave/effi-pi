# file-watch Extension: Sub-Module Hot-Reload Plan

## Problem

When iterating on a pi extension during a file-watch session, calling `/reload` ends the
current turn and requires re-establishing the watch loop. This is disruptive.

## Solution Architecture

Split the extension into a **stable harness** and a **hot-reloadable feature module**:

```
~/.pi/agent/extensions/file-watch/
  index.ts          ← stable harness (registers tools, events, commands)
  features.ts       ← hot-reloadable logic (instruction handling, reply logic, etc.)
  package.json      ← { "dependencies": { "jiti": "^2.7.0" } }
```

## How It Works

### 1. Stable Harness (`index.ts`)

Imports jiti and creates its own instance. All tool/event registrations are thin wrappers
that delegate to the current `features` object:

```ts
import { createJiti } from 'jiti';

let jitiInstance = createJiti(import.meta.url);
let features = jitiInstance('./features') as typeof import('./features');

function reloadFeatures() {
  jitiInstance = createJiti(import.meta.url);  // new instance = fresh cache
  features = jitiInstance('./features');        // re-require from disk
}
```

### 2. Hot-Reloadable Features (`features.ts`)

Contains all the logic that changes during iteration:
- Instruction parsing and handling
- Reply formatting
- Trigger detection
- Any new behaviour being developed

### 3. Trigger Mechanism

The `wait_for_instruction` tool checks for a `!reload` sentinel in the reply parameter
(or as a standalone instruction) before delegating to features:

```ts
pi.registerTool({
  name: 'wait_for_instruction',
  async execute(_id, params, signal) {
    if (params.reply?.startsWith('!reload') || params.instruction === '!reload') {
      reloadFeatures();
    }
    return features.waitForInstruction(params, signal);
  }
});
```

Alternatively, a dedicated `reload_features` tool can be registered for explicit control.

## Key Constraints

### What hot-reloads

- All logic in `features.ts` — instruction handling, reply formatting, new behaviours
- Any sub-modules that `features.ts` imports (via the same jiti instance)

### What does NOT hot-reload (still needs `/reload`)

- Changes to `index.ts` itself (tool schema, event handler registrations)
- Renaming or removing tools/commands
- Changes to module-level state managed in `index.ts`

### The critical gotcha

Do NOT destructure feature exports at module level:

```ts
// ❌ Wrong — captured reference won't update after reloadFeatures()
const { waitForInstruction } = features;

// ✅ Correct — always go through the features variable
features.waitForInstruction(params, signal);
```

## Why This Works

Pi's jiti is webpack-bundled and not accessible to extensions. But extensions can install
their own `jiti` dependency (via `package.json` next to the extension files). Each call to
`createJiti()` creates a fresh cache — so re-requiring `features.ts` through a new instance
always reads the current file from disk.

The extension's `pi.registerTool()` and `pi.on()` calls stay registered in pi's runtime
across the feature reload. Only the delegate target (`features` variable) changes.

## Session Flow Example

```
User writes: process this data and !reload
Agent:
  1. Detects !reload sentinel
  2. Calls reloadFeatures() — new jiti instance, fresh features.ts from disk
  3. Processes the instruction using updated features
  4. Calls wait_for_instruction again — no turn end, no loop restart
```

## Files to Create

| File | Purpose |
|------|---------|
| `~/.pi/agent/extensions/file-watch/index.ts` | Stable harness (already exists, needs update) |
| `~/.pi/agent/extensions/file-watch/features.ts` | Hot-reloadable logic (new) |
| `~/.pi/agent/extensions/file-watch/package.json` | `{ "dependencies": { "jiti": "^2.7.0" } }` |
