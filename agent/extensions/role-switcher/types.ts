/**
 * Shared type definitions — no pi runtime imports, safe to use in tests.
 */

export interface Role {
	provider?: string;
	model?: string;
	thinkingLevel?: "off" | "minimal" | "low" | "medium" | "high" | "xhigh";
	tools?: string[];
	instructions?: string;
	instructionsFile?: string;
	extensions?: string[];
	[key: string]: unknown;
}

export interface RolesConfig {
	[name: string]: Role;
}
