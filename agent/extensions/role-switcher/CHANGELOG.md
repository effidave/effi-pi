# Changelog

All notable changes to pi-role-switcher are documented here.

## 0.1.1 — 2026-05-18

- `instructionsFile` now expands a leading `~/` to the user's home directory (in addition to absolute and config-dir-relative paths).
- `roles.example.json` updated to use `~/.pi/agent/extensions/role-switcher/roles/<name>.md` so a copy-to-`~/.pi/agent/roles.json` works out of the box.
- README schema snippet corrected (malformed `thinkingLevel` line); Acknowledgements section expanded to list all improvements over preset.ts.
- New tests for `expandHome` (20/20 passing).

## 0.1.0 — 2026-05-18

Initial release.

- `/role <name>` command swaps system prompt, tools, model, and thinking level atomically.
- `/role off` restores session-original tool set, model, and thinking level (snapshotted at first activation — no hardcoded fallback list).
- Interactive picker via bare `/role` command (SelectList UI with descriptions).
- `Ctrl+Shift+R` cycle shortcut.
- `--role <name>` CLI flag.
- Footer status chip: `role:<name>` in accent colour.
- Hybrid JSON config: `roles.json` for metadata, optional `instructionsFile` pointer for long prompts (no YAML dependency).
- Unknown config keys preserved on Role records (forward-compatible with v0.2 `extensions` field).
- Full cross-session persistence: model + thinking level + tools + system prompt all restored on session restart.
- Seed roles: `code.md`, `legal.md`, `researcher.md`.
- Pure-function test suite (`__tests__/role-loader.test.ts`).
- Forked from `@earendil-works/pi-coding-agent` `examples/extensions/preset.ts` (Apache-2.0).
