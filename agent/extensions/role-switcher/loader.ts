/**
 * Pure config-loading and tool-computation functions.
 * No pi ExtensionAPI imports — safe to unit-test without the pi runtime.
 */

import { existsSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, resolve } from "node:path";
import type { Role, RolesConfig } from "./types.ts";

/**
 * Expand a leading `~` or `~/` to the user's home directory.
 * Other forms (`~user`) are not supported.
 */
export function expandHome(p: string): string {
	if (p === "~") return homedir();
	if (p.startsWith("~/") || p.startsWith("~\\")) return resolve(homedir(), p.slice(2));
	return p;
}

export type { Role, RolesConfig };

// ---------------------------------------------------------------------------
// Config loading
// ---------------------------------------------------------------------------

/**
 * Load a single roles.json file. Returns {} on missing or parse error.
 */
export function loadRolesFile(filePath: string): { roles: RolesConfig; configDir: string } {
	const configDir = dirname(filePath);

	if (!existsSync(filePath)) {
		return { roles: {}, configDir };
	}

	try {
		const content = readFileSync(filePath, "utf-8");
		const raw = JSON.parse(content) as Record<string, unknown>;

		const roles: RolesConfig = {};
		for (const [name, value] of Object.entries(raw)) {
			if (value && typeof value === "object" && !Array.isArray(value)) {
				// Spread without stripping unknown keys (forward-compat with v0.2 fields).
				roles[name] = value as Role;
			}
		}

		return { roles, configDir };
	} catch (err) {
		console.error(`[role-switcher] Failed to load roles from ${filePath}: ${err}`);
		return { roles: {}, configDir };
	}
}

/**
 * Merge global + project role configs. Project-local roles override global ones.
 * Returns merged config and a map of role-name → configDir for instructionsFile resolution.
 */
export function mergeRoleConfigs(
	globalResult: { roles: RolesConfig; configDir: string },
	projectResult: { roles: RolesConfig; configDir: string },
): { roles: RolesConfig; configDirs: Map<string, string> } {
	const roles: RolesConfig = { ...globalResult.roles, ...projectResult.roles };
	const configDirs = new Map<string, string>();

	for (const name of Object.keys(globalResult.roles)) {
		configDirs.set(name, globalResult.configDir);
	}
	for (const name of Object.keys(projectResult.roles)) {
		configDirs.set(name, projectResult.configDir);
	}

	return { roles, configDirs };
}

// ---------------------------------------------------------------------------
// Instructions resolution
// ---------------------------------------------------------------------------

/**
 * Resolve a role's system-prompt instructions text.
 * If both instructions and instructionsFile are set, instructionsFile wins.
 */
export function resolveInstructions(role: Role, configDir: string): string | undefined {
	if (role.instructionsFile) {
		if (role.instructions) {
			console.warn("[role-switcher] Both 'instructions' and 'instructionsFile' set — using instructionsFile.");
		}
		const expanded = expandHome(role.instructionsFile);
		const filePath = isAbsolute(expanded) ? expanded : resolve(configDir, expanded);

		if (!existsSync(filePath)) {
			console.error(`[role-switcher] instructionsFile not found: ${filePath}`);
			return undefined;
		}

		try {
			return readFileSync(filePath, "utf-8").trim();
		} catch (err) {
			console.error(`[role-switcher] Failed to read instructionsFile ${filePath}: ${err}`);
			return undefined;
		}
	}

	return role.instructions;
}

// ---------------------------------------------------------------------------
// Tool computation (v0.2 hook)
// ---------------------------------------------------------------------------

/**
 * Compute the tool list to pass to pi.setActiveTools() for a given role.
 *
 * Returns undefined if the role does not restrict tools — the caller should
 * skip the setActiveTools() call, leaving the active set intact.
 *
 * v0.2: extend this function to also include tools registered by extensions
 * listed in role.extensions[], using pi.getAllTools().sourceInfo for ownership.
 * The call site (applyRole in index.ts) is unchanged.
 */
export function computeAllowedTools(role: Role): string[] | undefined {
	return role.tools;
}
