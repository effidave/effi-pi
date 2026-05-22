import { type ExtensionAPI, createEditToolDefinition } from "@earendil-works/pi-coding-agent";

export default function (pi: ExtensionAPI) {
  // createEditToolDefinition returns the full ToolDefinition including execute,
  // renderCall, renderResult, prepareArguments, promptSnippet etc.
  // We use a placeholder cwd here; execute is overridden below to use ctx.cwd.
  const base = createEditToolDefinition(process.cwd());

  pi.registerTool({
    ...base,
    // Override execute to resolve paths against ctx.cwd (the live session directory)
    // rather than the cwd captured at extension load time.
    async execute(toolCallId, input, signal, onUpdate, ctx) {
      const liveBase = createEditToolDefinition(ctx.cwd);
      return liveBase.execute(toolCallId, input, signal, onUpdate, ctx);
    },
    promptGuidelines: [
      "Use edit for precise changes (edits[].oldText must match exactly)",
      "When changing multiple separate locations in one file, use one edit call with multiple entries in edits[] instead of multiple edit calls",
      "Each edits[].oldText is matched against the original file, not after earlier edits are applied. Do not emit overlapping or nested edits. Merge nearby changes into one edit.",
      "Keep edits[].oldText as small as possible while still being unique in the file. Do not pad with large unchanged regions.",
      "edits is of type Array, not a string.  It contains json.  There may be strings in the json but the value of edits should not be a string.",
    ],
  });
}


