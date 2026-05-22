/**
 * file-watch extension
 *
 * Provides a `wait_for_instruction` tool that blocks until a trigger token
 * (three consecutive `>` at end of file) appears, then returns the instruction.
 *
 * Also provides:
 *   --watch <filepath>   CLI flag: store filepath on session_start
 *   /watch <filepath>    Command: store filepath and kick off the loop
 *   before_agent_start   Injects watch-mode instructions into the system prompt
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import * as fs from "node:fs";
import * as fsPromises from "node:fs/promises";

// Module-level watcher map — never closed, persists for life of the process.
const watchers = new Map<string, fs.FSWatcher>();

// Filepath stored by --watch flag or /watch command.
let storedFilepath: string | undefined;

const TRIGGER_REGEX = />>>\s*$/;

async function hasTrigger(filepath: string): Promise<boolean> {
	try {
		const content = await fsPromises.readFile(filepath, "utf-8");
		return TRIGGER_REGEX.test(content);
	} catch {
		return false;
	}
}

async function readInstruction(filepath: string): Promise<string> {
	const content = await fsPromises.readFile(filepath, "utf-8");
	const idx = content.lastIndexOf(">>>");
	if (idx === -1) return content.trim();
	return content.slice(0, idx).trim();
}

function ensureWatcher(filepath: string): fs.FSWatcher {
	if (!watchers.has(filepath)) {
		const watcher = fs.watch(filepath, { persistent: false });
		watchers.set(filepath, watcher);
	}
	return watchers.get(filepath)!;
}

export default function (pi: ExtensionAPI) {
	// ----------------------------------------------------------------
	// CLI flag
	// ----------------------------------------------------------------
	pi.registerFlag("watch", {
		description: "Path to the file to watch for instructions",
		type: "string",
	});

	// ----------------------------------------------------------------
	// Session start — pick up --watch flag
	// ----------------------------------------------------------------
	pi.on("session_start", async (_event, _ctx) => {
		const fp = pi.getFlag("watch") as string | undefined;
		if (fp) {
			storedFilepath = fp;
		}
	});

	// ----------------------------------------------------------------
	// /watch command
	// ----------------------------------------------------------------
	pi.registerCommand("watch", {
		description: "Set a file to watch for instructions: /watch <filepath>",
		handler: async (args, ctx) => {
			const fp = args.trim();
			if (!fp) {
				ctx.ui.notify("Usage: /watch <filepath>", "warning");
				return;
			}
			storedFilepath = fp;
			ctx.ui.notify(`Watching ${fp}`, "info");
			pi.sendUserMessage("Start watching.", { deliverAs: "followUp" });
		},
	});

	// ----------------------------------------------------------------
	// System prompt injection
	// ----------------------------------------------------------------
	pi.on("before_agent_start", async (event, _ctx) => {
		const fp = storedFilepath;
		if (!fp) return;

		const injection = [
			``,
			`You are in file-watch mode, watching ${fp}.`,
			`- Call wait_for_instruction immediately with no reply to receive your first instruction.`,
			`- After processing each instruction, call wait_for_instruction again with your reply as the reply parameter.`,
			`- If the result is "timeout", call wait_for_instruction again immediately with no reply.`,
			`- Never end the turn voluntarily.`,
		].join("\n");

		if (event.systemPrompt.includes(injection)) return;

		return {
			systemPrompt: event.systemPrompt + injection,
		};
	});

	// ----------------------------------------------------------------
	// Tool: wait_for_instruction
	// ----------------------------------------------------------------
	pi.registerTool({
		name: "wait_for_instruction",
		label: "Wait for Instruction",
		description:
			"Wait until a trigger token (>>>) appears at the end of the watched file, then return the instruction text. " +
			"Optionally provide a reply to append to the file before waiting. " +
			"Returns {type:'text', text:'timeout'} after 600 s if no trigger appears — call again to keep waiting.",
		parameters: Type.Object({
			filepath: Type.Optional(
				Type.String({
					description:
						"Path to the file to watch. Defaults to the filepath set via --watch or /watch.",
				}),
			),
			reply: Type.Optional(
				Type.String({
					description:
						"Reply text to append to the file before waiting for the next instruction. " +
						"Omit on the first call.",
				}),
			),
		}),
		async execute(_toolCallId, params, signal) {
			const fp = params.filepath ?? storedFilepath;

			if (!fp) {
				return {
					content: [
						{
							type: "text",
							text: "Error: no filepath specified. Provide filepath or set one with /watch <filepath>.",
						},
					],
					details: {},
				};
			}

			// Write reply if provided (appended after trigger so file no longer ends with >>>)
			if (params.reply) {
				const now = new Date().toLocaleString("en-GB", {
					timeZone: "Europe/London",
					hour: "2-digit",
					minute: "2-digit",
					hour12: false,
					day: "2-digit",
					month: "short",
					year: "numeric",
				});
				const block = `\n\n${params.reply}\n\n_${now}_\n`;
				await fsPromises.appendFile(fp, block, "utf-8");
			}

			// Fast path: trigger already present
			if (await hasTrigger(fp)) {
				const instruction = await readInstruction(fp);
				return {
					content: [{ type: "text", text: instruction }],
					details: { filepath: fp, source: "immediate" },
				};
			}

			// Ensure a persistent fs.watch watcher exists
			const watcher = ensureWatcher(fp);

			return new Promise<{ content: Array<{ type: string; text: string }>; details: object }>(
				(resolve, reject) => {
					let done = false;

					const timeoutId = setTimeout(() => {
						if (done) return;
						done = true;
						cleanup();
						resolve({
							content: [{ type: "text", text: "timeout" }],
							details: { filepath: fp, source: "timeout" },
						});
					}, 600_000);

					const onAbort = () => {
						if (done) return;
						done = true;
						cleanup();
						// Do NOT remove watcher from map
						reject(new Error("Aborted"));
					};

					const onChange = async (_eventType: string) => {
						if (done) return;
						if (await hasTrigger(fp)) {
							done = true;
							cleanup();
							const instruction = await readInstruction(fp);
							resolve({
								content: [{ type: "text", text: instruction }],
								details: { filepath: fp, source: "watcher" },
							});
						}
					};

					function cleanup() {
						clearTimeout(timeoutId);
						watcher.off("change", onChange);
						signal?.removeEventListener("abort", onAbort);
					}

					watcher.on("change", onChange);
					if (signal?.aborted) {
						onAbort();
					} else {
						signal?.addEventListener("abort", onAbort);
					}
				},
			);
		},
	});
}
