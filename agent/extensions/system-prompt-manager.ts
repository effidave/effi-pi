/**
 * system-prompt-manager
 *
 * Commands:
 *   /sysprompt                       — show current state (path, mode, char/token count)
 *   /sysprompt <filepath>            — load file; APPENDS to pi's built-in prompt
 *   /sysprompt <filepath> --replace  — load file; REPLACES built-in prompt entirely
 *   /sysprompt print                 — display the current prompt in the TUI (collapsed,
 *                                      ctrl+o to expand; shows up to 12 lines in preview)
 *   /sysprompt reload                — re-read the current file from disk
 *   /sysprompt reset                 — revert to pi's default prompt
 *
 * Notes:
 *   - Default mode is APPEND: the custom file content is appended after pi's
 *     built-in system prompt (tools, guidelines, AGENTS.md, skills).
 *   - Use --replace for a clean-slate prompt (tool descriptions etc. are lost).
 *   - Load order: if another extension (e.g. inject-model-id) runs BEFORE this
 *     one and modifies the system prompt, --replace will wipe its additions.
 *     Extensions load alphabetically; 's' comes after most common prefixes.
 *   - ctx.getSystemPrompt() in idle context (e.g. command handler) returns the
 *     prompt from the previous turn, not the next. Safe for display; don't rely
 *     on it for injection decisions.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Box, Text } from "@earendil-works/pi-tui";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";

/**
 * Rough token estimate (cl100k / Claude tokenisation).
 * English prose averages ~3.5 chars/token; code/markdown skews higher.
 * Labelled "~N tokens" in UI to signal it is an estimate.
 */
function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}

// Separate customTypes for set vs reset - makes restore scan intent explicit.
const TYPE_SET = "sysprompt-set";
const TYPE_RESET = "sysprompt-reset";

interface SetData {
  promptPath: string;
  replaceMode: boolean;
}

/** Expand ~ and resolve relative paths against cwd. */
function expandPath(filepath: string, cwd: string): string {
  if (filepath === "~") return os.homedir();
  if (filepath.startsWith("~/") || filepath.startsWith("~\\")) {
    return path.join(os.homedir(), filepath.slice(2));
  }
  return path.resolve(cwd, filepath);
}

/** Read a file, returning its content or an error string. */
function readFile(filepath: string): { ok: true; content: string } | { ok: false; error: string } {
  try {
    const content = fs.readFileSync(filepath, "utf-8");
    return { ok: true, content };
  } catch (err: any) {
    return { ok: false, error: err.message ?? String(err) };
  }
}

export default function (pi: ExtensionAPI) {
  let customPromptPath: string | null = null;
  let customPromptContent: string | null = null;
  let replaceMode = false;

  // ── Helpers ──────────────────────────────────────────────────────────────

  function updateStatus(ctx: { ui: { setStatus: (key: string, value: string | undefined) => void } }): void {
    if (customPromptPath) {
      const mode = replaceMode ? "replace" : "append";
      const name = path.basename(customPromptPath);
      ctx.ui.setStatus("sysprompt", `● prompt: ${name} [${mode}]`);
    } else {
      ctx.ui.setStatus("sysprompt", undefined);
    }
  }

  function loadFromPath(filepath: string, replace: boolean): { ok: true } | { ok: false; error: string } {
    const result = readFile(filepath);
    if (!result.ok) return result;
    customPromptPath = filepath;
    customPromptContent = result.content;
    replaceMode = replace;
    return { ok: true };
  }

  // ── Session lifecycle ─────────────────────────────────────────────────────

  pi.on("session_start", async (_event, ctx) => {
    // Scan all entries; last set/reset wins.
    let lastType: typeof TYPE_SET | typeof TYPE_RESET | null = null;
    let lastData: SetData | null = null;

    for (const entry of ctx.sessionManager.getEntries()) {
      // Guard on entry.type === "custom" before touching customType.
      if (entry.type !== "custom") continue;
      if (entry.customType === TYPE_SET || entry.customType === TYPE_RESET) {
        lastType = entry.customType as typeof TYPE_SET | typeof TYPE_RESET;
        lastData = (entry.data ?? null) as SetData | null;
      }
    }

    if (lastType === TYPE_SET && lastData?.promptPath) {
      const result = loadFromPath(lastData.promptPath, lastData.replaceMode ?? false);
      if (result.ok) {
        updateStatus(ctx);
        ctx.ui.notify(`Custom system prompt restored: ${path.basename(lastData.promptPath)}`, "info");
      } else {
        ctx.ui.notify(
          `Could not restore system prompt from ${lastData.promptPath}: ${result.error}`,
          "error",
        );
      }
    }
    // If lastType === TYPE_RESET (or null), state stays cleared - nothing to do.
  });

  pi.on("session_shutdown", async (_event, ctx) => {
    ctx.ui.setStatus("sysprompt", undefined);
  });

  // ── Prompt injection ──────────────────────────────────────────────────────

  pi.on("before_agent_start", async (event, _ctx) => {
    if (!customPromptContent) return;

    if (replaceMode) {
      // Clean-slate: replaces pi's built-in prompt (tools, guidelines, AGENTS.md,
      // skills, and other extensions' additions) entirely.
      return { systemPrompt: customPromptContent };
    } else {
      // Append mode: preserves pi's built-in prompt; custom content is appended.
      return { systemPrompt: `${event.systemPrompt}\n\n${customPromptContent}` };
    }
  });

  // ── Message renderer for /sysprompt print ──────────────────────────────────

  pi.registerMessageRenderer("sysprompt-print", (message, { expanded }, theme) => {
    const details = message.details as { label: string; chars: number; tokens: number } | undefined;
    const label = details?.label ?? "System prompt";
    const chars = details?.chars ?? 0;
    const tokens = details?.tokens ?? 0;

    const box = new Box(1, 1, (t) => theme.bg("customMessageBg", t));

    if (expanded) {
      const header = theme.fg("accent", label) +
        theme.fg("dim", `  ${chars} chars, ~${tokens} tokens`);
      box.addChild(new Text(header + "\n\n" + message.content, 0, 0));
    } else {
      const lines = message.content.split("\n");
      const previewLines = lines.slice(0, 12);
      const remaining = lines.length - previewLines.length;
      const summary = theme.fg("accent", label) +
        theme.fg("dim", `  ${chars} chars, ~${tokens} tokens`) +
        "\n" + previewLines.map((l) => theme.fg("muted", l)).join("\n") +
        (remaining > 0 ? "\n" + theme.fg("dim", `... (${remaining} more lines, ctrl+o to expand)`) : "");
      box.addChild(new Text(summary, 0, 0));
    }

    return box;
  });

  // ── /sysprompt command ────────────────────────────────────────────────────

  pi.registerCommand("sysprompt", {
    description:
      "View or change the system prompt. Usage: /sysprompt [<filepath> [--replace] | print | reload | reset]",

    handler: async (args, ctx) => {
      const trimmed = args?.trim() ?? "";

      // ── /sysprompt (no args) - show current state ──────────────────────
      if (!trimmed) {
        if (customPromptPath) {
          const mode = replaceMode ? "REPLACE (built-in prompt discarded)" : "APPEND (added after built-in prompt)";
          const chars = customPromptContent?.length ?? 0;
          const lines = customPromptContent?.split("\n").length ?? 0;
          const tokens = estimateTokens(customPromptContent ?? "");
          ctx.ui.notify(
            `Custom prompt active\nFile: ${customPromptPath}\nMode: ${mode}\nSize: ${chars} chars, ${lines} lines, ~${tokens} tokens`,
            "info",
          );
        } else {
          // ctx.getSystemPrompt() in idle context returns the prompt from the
          // previous turn - accurate for display but not guaranteed to match
          // exactly what the next turn will see (e.g. if other extensions inject).
          const prompt = ctx.getSystemPrompt();
          const chars = prompt.length;
          const lines = prompt.split("\n").length;
          const tokens = estimateTokens(prompt);
          ctx.ui.notify(
            `Using pi default system prompt\nSize: ${chars} chars, ${lines} lines, ~${tokens} tokens\n(Use /sysprompt <filepath> to load a custom prompt)`,
            "info",
          );
        }
        return;
      }

      // ── /sysprompt print ─────────────────────────────────────────────
      if (trimmed === "print") {
        let text: string;
        let label: string;
        if (customPromptPath && customPromptContent) {
          text = customPromptContent;
          label = `Custom prompt: ${customPromptPath}`;
        } else {
          // See note on getSystemPrompt() in idle context above.
          text = ctx.getSystemPrompt();
          label = "Pi default system prompt";
        }
        pi.sendMessage({
          customType: "sysprompt-print",
          content: text,
          display: true,
          details: { label, chars: text.length, tokens: estimateTokens(text) },
        });
        return;
      }

      // ── /sysprompt reset ──────────────────────────────────────────────
      if (trimmed === "reset") {
        if (!customPromptPath) {
          ctx.ui.notify("No custom prompt is active.", "info");
          return;
        }
        customPromptPath = null;
        customPromptContent = null;
        replaceMode = false;
        pi.appendEntry(TYPE_RESET, {});
        updateStatus(ctx);
        ctx.ui.notify("System prompt reset to pi default.", "info");
        return;
      }

      // ── /sysprompt reload ─────────────────────────────────────────────
      if (trimmed === "reload") {
        if (!customPromptPath) {
          ctx.ui.notify("No custom prompt is active. Use /sysprompt <filepath> to load one.", "error");
          return;
        }
        const result = readFile(customPromptPath);
        if (!result.ok) {
          ctx.ui.notify(`Could not reload ${customPromptPath}: ${result.error}`, "error");
          return;
        }
        customPromptContent = result.content;
        ctx.ui.notify(
          `Reloaded: ${path.basename(customPromptPath)} (${result.content.length} chars, ~${estimateTokens(result.content)} tokens)`,

          "info",
        );
        return;
      }

      // ── /sysprompt <filepath> [--replace] ─────────────────────────────
      const replaceFlag = trimmed.endsWith(" --replace");
      const rawPath = replaceFlag ? trimmed.slice(0, -" --replace".length).trim() : trimmed;

      if (!rawPath) {
        ctx.ui.notify("Please provide a filepath. Usage: /sysprompt <filepath> [--replace]", "error");
        return;
      }

      const resolvedPath = expandPath(rawPath, ctx.cwd);
      const result = loadFromPath(resolvedPath, replaceFlag);

      if (!result.ok) {
        ctx.ui.notify(`Could not read file: ${result.error}`, "error");
        return;
      }

      pi.appendEntry(TYPE_SET, { promptPath: resolvedPath, replaceMode: replaceFlag } satisfies SetData);
      updateStatus(ctx);

      const chars = customPromptContent?.length ?? 0;
      const lines = customPromptContent?.split("\n").length ?? 0;
      const tokens = estimateTokens(customPromptContent ?? "");
      const mode = replaceFlag ? "replace" : "append";
      ctx.ui.notify(
        `System prompt loaded [${mode} mode]\nFile: ${resolvedPath}\nSize: ${chars} chars, ${lines} lines, ~${tokens} tokens`,
        "info",
      );
    },
  });
}
