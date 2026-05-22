/**
 * Minimal Prompt Extension
 * 
 * Provides a --minimal-prompt flag that replaces the entire system prompt
 * with a minimal version, stripping all default pi instructions, AGENTS.md,
 * skills, and other additions.
 * 
 * Usage:
 *   pi --minimal-prompt "Your task here"
 *   pi -c --minimal-prompt
 * 
 * WARNING: This strips all pi defaults. The agent won't know about skills,
 * file references (@file), or advanced pi features. Use only for experiments
 * or when you want absolute control over the prompt.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  // Register --minimal-prompt flag
  pi.registerFlag("minimal-prompt", {
    description: "Use minimal system prompt (strips all pi defaults)",
    type: "boolean",
  });

  // Optional: register a command for toggling in-session
  pi.registerCommand("minimal-prompt", {
    description: "Toggle minimal prompt mode (requires session restart to take full effect)",
    handler: async (args, ctx) => {
      const currentValue = pi.getFlag("minimal-prompt");
      const newValue = !currentValue;
      
      // Note: Can't dynamically change flags, this is just for info
      ctx.ui.notify(
        `Minimal prompt is currently: ${currentValue ? "ON" : "OFF"}. ` +
        `To ${newValue ? "enable" : "disable"}, restart with ${newValue ? "--minimal-prompt" : "without --minimal-prompt"}`,
        "info"
      );
    },
  });

  // Replace system prompt if flag is set
  pi.on("before_agent_start", async (event) => {
    // Only activate if --minimal-prompt flag is set
    const minimalMode = pi.getFlag("minimal-prompt");
    if (!minimalMode) return;

    // Get all available tools dynamically
    const tools = pi.getAllTools();
    const toolList = tools.map(t => `- **${t.name}**: ${t.description}`).join("\n");

    // Construct minimal system prompt
    const minimalPrompt = `You are a helpful AI assistant.

## Available Tools

${toolList}

## How to Use Tools

1. When you need to perform an action (read a file, run a command, edit code), call the appropriate tool
2. Provide valid parameters in JSON format
3. Wait for the tool result before responding
4. Use multiple tools in sequence if needed

## Guidelines

- Be concise and direct
- Use tools to accomplish tasks
- Always read files before editing them
- Prefer the 'edit' tool for targeted changes
- Use 'write' for creating new files or complete rewrites
- When using bash, consider error handling

Keep responses helpful and to the point.`;

    return {
      systemPrompt: minimalPrompt,
    };
  });

  // Show status in footer when active
  pi.on("session_start", async (_event, ctx) => {
    const minimalMode = pi.getFlag("minimal-prompt");
    if (minimalMode) {
      ctx.ui.notify("⚡ Minimal prompt mode active", "info");
      ctx.ui.setStatus("minimal-prompt", ctx.ui.theme.fg("warning", "minimal-prompt"));
    }
  });
}
