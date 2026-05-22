/**
 * Pure-function tests for role-switcher config loading and tool computation.
 *
 * Run with: npx tsx --test __tests__/role-loader.test.ts
 */

import { readFileSync, writeFileSync, mkdirSync, rmSync } from "node:fs";
import { join, resolve, isAbsolute, sep } from "node:path";
import { tmpdir, homedir } from "node:os";
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";

// Import only from loader.ts and types.ts — no pi runtime dependency.
import { computeAllowedTools, expandHome, loadRolesFile, mergeRoleConfigs, resolveInstructions } from "../loader.ts";
import type { Role } from "../types.ts";

// ---------------------------------------------------------------------------
// computeAllowedTools
// ---------------------------------------------------------------------------

describe("computeAllowedTools", () => {
	it("returns undefined when role.tools is omitted", () => {
		const role: Role = { thinkingLevel: "high" };
		assert.equal(computeAllowedTools(role), undefined);
	});

	it("returns the tools array verbatim when present", () => {
		const role: Role = { tools: ["read", "grep", "find"] };
		assert.deepEqual(computeAllowedTools(role), ["read", "grep", "find"]);
	});

	it("returns an empty array when role.tools is explicitly empty", () => {
		const role: Role = { tools: [] };
		assert.deepEqual(computeAllowedTools(role), []);
	});

	it("does not mutate the role object", () => {
		const role: Role = { tools: ["read"] };
		const result = computeAllowedTools(role);
		assert.deepEqual(result, ["read"]);
		assert.deepEqual(role.tools, ["read"]);
	});
});

// ---------------------------------------------------------------------------
// loadRolesFile + mergeRoleConfigs
// ---------------------------------------------------------------------------

describe("config loading", () => {
	let tmpDir: string;

	before(() => {
		tmpDir = join(tmpdir(), `role-switcher-test-${Date.now()}`);
		mkdirSync(tmpDir, { recursive: true });
	});

	after(() => {
		rmSync(tmpDir, { recursive: true, force: true });
	});

	it("parses a valid roles.json correctly", () => {
		const filePath = join(tmpDir, "roles1.json");
		writeFileSync(filePath, JSON.stringify({
			legal: { model: "claude-opus-4.7", tools: ["read", "grep"] },
		}));
		const { roles } = loadRolesFile(filePath);
		assert.ok("legal" in roles);
		assert.equal(roles["legal"].model, "claude-opus-4.7");
		assert.deepEqual(roles["legal"].tools, ["read", "grep"]);
	});

	it("returns empty roles for a non-existent file", () => {
		const { roles } = loadRolesFile(join(tmpDir, "does-not-exist.json"));
		assert.deepEqual(roles, {});
	});

	it("project config overrides global config for same-named role", () => {
		const globalPath = join(tmpDir, "global-roles.json");
		const projectPath = join(tmpDir, "project-roles.json");
		writeFileSync(globalPath, JSON.stringify({ legal: { model: "global-model" }, code: { model: "shared" } }));
		writeFileSync(projectPath, JSON.stringify({ legal: { model: "project-model" } }));

		const merged = mergeRoleConfigs(loadRolesFile(globalPath), loadRolesFile(projectPath));
		assert.equal(merged.roles["legal"].model, "project-model");
		assert.equal(merged.roles["code"].model, "shared");
	});

	it("global-only roles survive the merge", () => {
		const globalPath = join(tmpDir, "g2.json");
		const projectPath = join(tmpDir, "p2.json");
		writeFileSync(globalPath, JSON.stringify({ researcher: { thinkingLevel: "high" } }));
		writeFileSync(projectPath, JSON.stringify({ legal: {} }));

		const { roles } = mergeRoleConfigs(loadRolesFile(globalPath), loadRolesFile(projectPath));
		assert.ok("researcher" in roles);
		assert.ok("legal" in roles);
	});

	it("unknown keys are preserved on the Role record (forward-compat)", () => {
		const filePath = join(tmpDir, "fwcompat.json");
		writeFileSync(filePath, JSON.stringify({
			legal: { model: "claude-opus-4.7", extensions: ["wp-ext"], futureField: 42 },
		}));
		const { roles } = loadRolesFile(filePath);
		const legal = roles["legal"] as Record<string, unknown>;
		assert.deepEqual(legal["extensions"], ["wp-ext"]);
		assert.equal(legal["futureField"], 42);
	});

	it("array values at the top level are skipped (not a role object)", () => {
		const filePath = join(tmpDir, "arrays.json");
		writeFileSync(filePath, JSON.stringify({ notARole: ["a", "b"], realRole: {} }));
		const { roles } = loadRolesFile(filePath);
		assert.ok(!("notARole" in roles));
		assert.ok("realRole" in roles);
	});

	it("invalid JSON returns an empty object", () => {
		const filePath = join(tmpDir, "bad.json");
		writeFileSync(filePath, "this is not json {{{");
		const { roles } = loadRolesFile(filePath);
		assert.deepEqual(roles, {});
	});
});

// ---------------------------------------------------------------------------
// resolveInstructions
// ---------------------------------------------------------------------------

describe("resolveInstructions", () => {	let tmpDir: string;

	before(() => {
		tmpDir = join(tmpdir(), `role-switcher-instr-test-${Date.now()}`);
		mkdirSync(tmpDir, { recursive: true });
	});

	after(() => {
		rmSync(tmpDir, { recursive: true, force: true });
	});

	it("reads instructionsFile relative to configDir", () => {
		const promptPath = join(tmpDir, "legal.md");
		writeFileSync(promptPath, "  You are a lawyer.  ");

		const role: Role = { instructionsFile: "legal.md" };
		const result = resolveInstructions(role, tmpDir);
		assert.equal(result, "You are a lawyer.");
	});

	it("falls back to inline instructions when instructionsFile absent", () => {
		const role: Role = { instructions: "Be helpful." };
		const result = resolveInstructions(role, tmpDir);
		assert.equal(result, "Be helpful.");
	});

	it("returns undefined when neither instructions nor instructionsFile is set", () => {
		const role: Role = { model: "claude-opus-4.7" };
		const result = resolveInstructions(role, tmpDir);
		assert.equal(result, undefined);
	});

	it("prefers instructionsFile over inline instructions", () => {
		const promptPath = join(tmpDir, "prefer-file.md");
		writeFileSync(promptPath, "From file.");
		const role: Role = { instructions: "From inline.", instructionsFile: "prefer-file.md" };
		const result = resolveInstructions(role, tmpDir);
		assert.equal(result, "From file.");
	});

	it("returns undefined and logs error when instructionsFile is missing", () => {
		const role: Role = { instructionsFile: "nonexistent.md" };
		const result = resolveInstructions(role, tmpDir);
		assert.equal(result, undefined);
	});
});

// ---------------------------------------------------------------------------
// expandHome
// ---------------------------------------------------------------------------

describe("expandHome", () => {
	it("expands bare ~ to homedir", () => {
		assert.equal(expandHome("~"), homedir());
	});

	it("expands ~/ prefix", () => {
		const result = expandHome("~/sub/dir");
		assert.ok(result.startsWith(homedir()));
		assert.ok(result.endsWith(`sub${sep}dir`));
	});

	it("leaves absolute paths untouched", () => {
		const abs = isAbsolute("/abs/path") ? "/abs/path" : "C:\\abs\\path";
		assert.equal(expandHome(abs), abs);
	});

	it("leaves relative paths untouched", () => {
		assert.equal(expandHome("relative/path"), "relative/path");
	});
});
