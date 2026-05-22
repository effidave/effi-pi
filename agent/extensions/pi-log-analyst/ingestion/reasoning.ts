// Reasoning trace extractor per pi-log-analyst-spec §11.1.
// Walks the active branch in order; emits one ReasoningTrace per `thinking` block in assistant messages.

import type {
  ParsedEntry,
  ReasoningTrace,
  AssistantMessage,
  ThinkingBlock,
  ToolCallBlock,
} from "../types.ts";

export function extractTraces(branch: ParsedEntry[], maxTraceLength = 10000): ReasoningTrace[] {
  const traces: ReasoningTrace[] = [];
  let lastUserMessage = "";
  let currentThinkingLevel = "off";
  let currentTurn = 0;

  for (const e of branch) {
    if (e.type === "thinking_level_change") {
      currentThinkingLevel = e.thinkingLevel ?? currentThinkingLevel;
      continue;
    }
    if (e.type !== "message") continue;
    const msg = e.message;
    if (!msg) continue;

    if (msg.role === "user") {
      lastUserMessage = userMessageToText(msg.content);
      continue;
    }
    if (msg.role !== "assistant") continue;

    const am = msg as AssistantMessage;
    const blocks = Array.isArray(am.content) ? am.content : [];
    const followingToolCalls: Array<{ name: string; arguments: unknown }> = [];
    for (const b of blocks) {
      if (b && (b as any).type === "toolCall") {
        const tc = b as ToolCallBlock;
        followingToolCalls.push({
          name: tc.name,
          arguments: tc.arguments ?? tc.input ?? {},
        });
      }
    }
    for (const b of blocks) {
      if (!b || (b as any).type !== "thinking") continue;
      const tb = b as ThinkingBlock;
      const text = (tb.thinking ?? "").slice(0, maxTraceLength);
      traces.push({
        entryId: e.id,
        turnIndex: currentTurn,
        model: am.model ?? "",
        provider: am.provider ?? "",
        thinkingLevel: currentThinkingLevel,
        text,
        thinkingSignature: tb.thinkingSignature,
        timestamp: e.timestamp,
        precedingUserPrompt: lastUserMessage,
        followingToolCalls,
        stopReason: am.stopReason ?? "",
      });
    }
    currentTurn += 1;
  }
  return traces;
}

function userMessageToText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((b) => {
        if (b && typeof b === "object" && (b as any).type === "text") {
          return String((b as any).text ?? "");
        }
        return "";
      })
      .join("\n")
      .trim();
  }
  return "";
}
