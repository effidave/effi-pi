/**
 * Role Switcher Extension
 *
 * Gives pi an in-session `/role <name>` command that swaps system prompt,
 * tool set, model, and thinking level atomically.
 *
 * Designed for switching between named "roles" such as a coding harness and
 * a legal-contract-review harness, without leaving the session.
 *
 * Config files (merged, project takes precedence):
 * - ~/.pi/agent/roles.json  (global)
 * - <cwd>/.pi/roles.json   (project-local)
 *
 * Example roles.json:
 * ```json
 * {
 *   "legal": {
 *     "provider": "anthropic",
 *     "model": "claude-opus-4.7",
 *     "thinkingLevel": "high",
 *     "tools": ["read", "grep", "find", "ls"],
 *     "instructionsFile": "roles/legal.md"
 *   },
 *   "code": {
 *     "model": "claude-sonnet-4.6",
 *     "thinkingLevel": "medium",
 *     "instructionsFile": "roles/code.md"
 *   }
 * }
 * ```
 *
 * Usage:
 * - `pi --role legal`     — start with the legal role active
 * - `/role`               — open interactive picker
 * - `/role legal`         — switch to legal role directly
 * - `/role off`           — clear active role, restore session defaults
 * - `Ctrl+Shift+R`        — cycle through roles
 *
 * Forked from @earendil-works/pi-coding-agent examples/extensions/preset.ts
 * (Apache-2.0). Adaptations: markdown instructionsFile, named computeAllowedTools,
 * full persistence restore, correct tool-restore snapshot, /role command.
 *
 * v0.2 roadmap: per-role extension scoping via `extensions: string[]` field.
 * The field is already accepted in config (unknown keys are not stripped) and
 * will be wired in v0.2 via pi.getAllTools().sourceInfo to filter custom tools
 * by owning extension. See README for details.
 */

import { join } from "node:path";
import type { Api, Model } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DynamicBorder, getAgentDir } from "@earendil-works/pi-coding-agent";
import { Container, Key, type SelectItem, SelectList, Text } from "@earendil-works/pi-tui";
import {
	computeAllowedTools,
	loadRolesFile,
	mergeRoleConfigs,
	resolveInstructions,
} from "./loader.ts";
import type { Role, RolesConfig } from "./types.ts";

// Re-export for consumers and tests.
export type { Role, RolesConfig };
export { computeAllowedTools };

// ---------------------------------------------------------------------------
// Internal types
// ---------------------------------------------------------------------------

interface OriginalState {
	model: Model<Api> | undefined;
	thinkingLevel: "off" | "minimal" | "low" | "medium" | "high" | "xhigh";
	tools: string[];
}

interface RoleStateEntry {
	name: string;
}

// ---------------------------------------------------------------------------
// Config loading
// ---------------------------------------------------------------------------

function loadRoles(cwd: string): { roles: RolesConfig; configDirs: Map<string, string> } {
	const globalPath = join(getAgentDir(), "roles.json");
	const projectPath = join(cwd, ".pi", "roles.json");
	return mergeRoleConfigs(loadRolesFile(globalPath), loadRolesFile(projectPath));
}

// ---------------------------------------------------------------------------
// Extension
// ---------------------------------------------------------------------------

export default function roleSwitcherExtension(pi: ExtensionAPI) {
	let roles: RolesConfig = {};
	let configDirs: Map<string, string> = new Map();
	let activeRoleName: string | undefined;
	let activeInstructions: string | undefined;
	let originalState: OriginalState | undefined;

	// Register --role CLI flag
	pi.registerFlag("role", {
		description: "Role configuration to activate at session start",
		type: "string",
	});

	// ---------------------------------------------------------------------------
	// Apply / restore
	// ---------------------------------------------------------------------------

	/**
	 * Apply a named role. Snapshots original state on first activation.
	 */
	async function applyRole(name: string, role: Role, ctx: ExtensionContext): Promise<void> {
		// Snapshot original state before the very first activation.
		if (activeRoleName === undefined) {
			originalState = {
				model: ctx.model,
				thinkingLevel: pi.getThinkingLevel(),
				tools: pi.getActiveTools(),
			};
		}

		// Apply model
		if (role.provider && role.model) {
			const model = ctx.modelRegistry.find(role.provider, role.model);
			if (model) {
				const ok = await pi.setModel(model);
				if (!ok) {
					ctx.ui.notify(`Role "${name}": no API key for ${role.provider}/${role.model}`, "warning");
				}
			} else {
				ctx.ui.notify(`Role "${name}": model ${role.provider}/${role.model} not found`, "warning");
			}
		} else if (role.model && !role.provider) {
			ctx.ui.notify(
				`Role "${name}": 'provider' is required alongside 'model'. Skipping model switch.`,
				"warning",
			);
		}

		// Apply thinking level
		if (role.thinkingLevel) {
			pi.setThinkingLevel(role.thinkingLevel);
		}

		// Apply tools (computeAllowedTools returns undefined → leave set intact)
		const allowedTools = computeAllowedTools(role);
		if (allowedTools !== undefined) {
			const allToolNames = pi.getAllTools().map((t) => t.name);
			const valid = allowedTools.filter((t) => allToolNames.includes(t));
			const invalid = allowedTools.filter((t) => !allToolNames.includes(t));
			if (invalid.length > 0) {
				ctx.ui.notify(`Role "${name}": unknown tools ignored: ${invalid.join(", ")}`, "warning");
			}
			if (valid.length > 0) {
				pi.setActiveTools(valid);
			}
		}

		// Resolve and store instructions for system-prompt injection
		const configDir = configDirs.get(name) ?? getAgentDir();
		activeInstructions = resolveInstructions(role, configDir);
		activeRoleName = name;
	}

	/**
	 * Clear the active role and restore the snapshotted original state.
	 */
	async function clearRole(ctx: ExtensionContext): Promise<void> {
		activeRoleName = undefined;
		activeInstructions = undefined;

		if (originalState) {
			if (originalState.model) {
				await pi.setModel(originalState.model);
			}
			pi.setThinkingLevel(originalState.thinkingLevel);
			// Restore the actual tool set from the snapshot — never hardcode a list.
			pi.setActiveTools(originalState.tools);
		}

		ctx.ui.notify("Role cleared, defaults restored", "info");
		updateStatus(ctx);
	}

	// ---------------------------------------------------------------------------
	// Status
	// ---------------------------------------------------------------------------

	function updateStatus(ctx: ExtensionContext): void {
		if (activeRoleName) {
			ctx.ui.setStatus("role", ctx.ui.theme.fg("accent", `role:${activeRoleName}`));
		} else {
			ctx.ui.setStatus("role", undefined);
		}
	}

	// ---------------------------------------------------------------------------
	// Selector UI
	// ---------------------------------------------------------------------------

	function buildRoleDescription(role: Role): string {
		const parts: string[] = [];
		if (role.provider && role.model) parts.push(`${role.provider}/${role.model}`);
		else if (role.model) parts.push(role.model);
		if (role.thinkingLevel) parts.push(`thinking:${role.thinkingLevel}`);
		if (role.tools) parts.push(`tools:${role.tools.join(",")}`);
		if (role.instructionsFile) parts.push(`file:${role.instructionsFile}`);
		else if (role.instructions) {
			const t = role.instructions.length > 30 ? `${role.instructions.slice(0, 27)}...` : role.instructions;
			parts.push(`"${t}"`);
		}
		return parts.join(" | ");
	}

	async function showRoleSelector(ctx: ExtensionContext): Promise<void> {
		const roleNames = Object.keys(roles);
		if (roleNames.length === 0) {
			ctx.ui.notify("No roles defined. Add roles to ~/.pi/agent/roles.json or .pi/roles.json", "warning");
			return;
		}

		const items: SelectItem[] = roleNames.map((name) => ({
			value: name,
			label: name === activeRoleName ? `${name} (active)` : name,
			description: buildRoleDescription(roles[name]),
		}));

		items.push({
			value: "(off)",
			label: "(off)",
			description: "Clear active role, restore defaults",
		});

		const result = await ctx.ui.custom<string | null>((tui, theme, _kb, done) => {
			const container = new Container();
			container.addChild(new DynamicBorder((str) => theme.fg("accent", str)));
			container.addChild(new Text(theme.fg("accent", theme.bold("Switch role"))));

			const selectList = new SelectList(items, Math.min(items.length, 10), {
				selectedPrefix: (text) => theme.fg("accent", text),
				selectedText: (text) => theme.fg("accent", text),
				description: (text) => theme.fg("muted", text),
				scrollInfo: (text) => theme.fg("dim", text),
				noMatch: (text) => theme.fg("warning", text),
			});

			selectList.onSelect = (item) => done(item.value);
			selectList.onCancel = () => done(null);

			container.addChild(selectList);
			container.addChild(new Text(theme.fg("dim", "↑↓ navigate • enter select • esc cancel")));
			container.addChild(new DynamicBorder((str) => theme.fg("accent", str)));

			return {
				render(width: number) {
					return container.render(width);
				},
				invalidate() {
					container.invalidate();
				},
				handleInput(data: string) {
					selectList.handleInput(data);
					tui.requestRender();
				},
			};
		});

		if (!result) return;

		if (result === "(off)") {
			await clearRole(ctx);
			return;
		}

		const role = roles[result];
		if (role) {
			await applyRole(result, role, ctx);
			ctx.ui.notify(`Role "${result}" activated`, "info");
			updateStatus(ctx);
		}
	}

	// ---------------------------------------------------------------------------
	// Cycle shortcut — Ctrl+Shift+R
	// ---------------------------------------------------------------------------

	function getRoleOrder(): string[] {
		return Object.keys(roles).sort();
	}

	async function cycleRole(ctx: ExtensionContext): Promise<void> {
		const roleNames = getRoleOrder();
		if (roleNames.length === 0) {
			ctx.ui.notify("No roles defined. Add roles to ~/.pi/agent/roles.json or .pi/roles.json", "warning");
			return;
		}

		const cycleList = ["(off)", ...roleNames];
		const current = activeRoleName ?? "(off)";
		const currentIndex = cycleList.indexOf(current);
		const nextIndex = currentIndex === -1 ? 0 : (currentIndex + 1) % cycleList.length;
		const next = cycleList[nextIndex];

		if (next === "(off)") {
			await clearRole(ctx);
			return;
		}

		const role = roles[next];
		if (!role) return;

		await applyRole(next, role, ctx);
		ctx.ui.notify(`Role "${next}" activated`, "info");
		updateStatus(ctx);
	}

	pi.registerShortcut(Key.ctrlShift("r"), {
		description: "Cycle roles",
		handler: async (ctx) => {
			await cycleRole(ctx);
		},
	});

	// ---------------------------------------------------------------------------
	// /role command
	// ---------------------------------------------------------------------------

	pi.registerCommand("role", {
		description: "Switch role configuration (system prompt, tools, model, thinking)",
		handler: async (args, ctx) => {
			const arg = args?.trim();

			if (!arg) {
				await showRoleSelector(ctx);
				return;
			}

			if (arg === "off") {
				await clearRole(ctx);
				return;
			}

			const role = roles[arg];
			if (!role) {
				const available = Object.keys(roles).join(", ") || "(none defined)";
				ctx.ui.notify(`Unknown role "${arg}". Available: ${available}`, "error");
				return;
			}

			await applyRole(arg, role, ctx);
			ctx.ui.notify(`Role "${arg}" activated`, "info");
			updateStatus(ctx);
		},
	});

	// ---------------------------------------------------------------------------
	// System prompt injection
	// ---------------------------------------------------------------------------

	pi.on("before_agent_start", async (event) => {
		if (activeInstructions) {
			return {
// append //
// 				systemPrompt: `${event.systemPrompt}\n\n${activeInstructions}`,
// replace //
				systemPrompt: `${activeInstructions}`,
			};
		}
	});

	// ---------------------------------------------------------------------------
	// Session lifecycle
	// ---------------------------------------------------------------------------

	pi.on("session_start", async (_event, ctx) => {
		const loaded = loadRoles(ctx.cwd);
		roles = loaded.roles;
		configDirs = loaded.configDirs;

		// --role CLI flag takes priority
		const roleFlag = pi.getFlag("role");
		if (typeof roleFlag === "string" && roleFlag) {
			const role = roles[roleFlag];
			if (role) {
				await applyRole(roleFlag, role, ctx);
				ctx.ui.notify(`Role "${roleFlag}" activated`, "info");
			} else {
				const available = Object.keys(roles).join(", ") || "(none defined)";
				ctx.ui.notify(`Unknown role "${roleFlag}". Available: ${available}`, "warning");
			}
			updateStatus(ctx);
			return;
		}

		// Restore persisted role from session history
		const entries = ctx.sessionManager.getEntries();
		const roleEntry = entries
			.filter(
				(e: { type: string; customType?: string }) => e.type === "custom" && e.customType === "role-state",
			)
			.pop() as { data?: RoleStateEntry } | undefined;

		if (roleEntry?.data?.name) {
			const role = roles[roleEntry.data.name];
			if (role) {
				// Full restore — re-apply model, thinking, tools, and instructions.
				await applyRole(roleEntry.data.name, role, ctx);
				ctx.ui.notify(`Role "${roleEntry.data.name}" restored`, "info");
			}
		}

		updateStatus(ctx);
	});

	// Persist active role name at the start of every turn.
	pi.on("turn_start", async () => {
		if (activeRoleName) {
			pi.appendEntry("role-state", { name: activeRoleName } satisfies RoleStateEntry);
		}
	});
}
