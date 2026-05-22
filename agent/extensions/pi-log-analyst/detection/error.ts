// Error-class deterministic detectors.
// ERR_TOOL_FAILURE: toolResult with isError === true
// ERR_STOP_REASON_ERROR: assistant message with stopReason === "error"
// ERR_STOP_REASON_LENGTH: assistant message with stopReason === "length"
// BASH_ERROR_EXIT: bash toolResult with details.exitCode !== 0

import type { Signal, AssistantMessage, ToolResultMessage } from "../types.ts";
import { makeSignal, type DetectorContext } from "./base.ts";

export function detectErrors(dc: DetectorContext): Signal[] {
  const out: Signal[] = [];
  const branch = dc.ctx.branch;
  for (const e of branch) {
    if (e.type !== "message") continue;
    const msg = e.message;
    if (!msg) continue;
    if (msg.role === "assistant") {
      const am = msg as AssistantMessage;
      if (am.stopReason === "error") {
        out.push(
          makeSignal({
            id: "ERR_STOP_REASON_ERROR",
            severity: "high",
            description: "Assistant turn stopped with error.",
            evidence: `Entry ${e.id}: stopReason=error${am.errorMessage ? ` — ${am.errorMessage}` : ""}`,
            entryIds: [e.id],
            recommendation: "Investigate the error message and retry the turn.",
          })
        );
      } else if (am.stopReason === "length") {
        out.push(
          makeSignal({
            id: "ERR_STOP_REASON_LENGTH",
            severity: "medium",
            description: "Assistant turn truncated by length.",
            evidence: `Entry ${e.id}: stopReason=length`,
            entryIds: [e.id],
            recommendation:
              "Output exceeded the model's response budget. Consider compaction or splitting the request.",
          })
        );
      }
    } else if (msg.role === "toolResult") {
      const tr = msg as ToolResultMessage;
      if (tr.isError) {
        out.push(
          makeSignal({
            id: "ERR_TOOL_FAILURE",
            severity: "high",
            description: `Tool \`${tr.toolName}\` returned an error.`,
            evidence: `Entry ${e.id}: ${tr.toolName} (call ${tr.toolCallId}) returned isError=true`,
            entryIds: [e.id],
            recommendation: "Inspect the tool output and address the failure or retry with corrected inputs.",
          })
        );
      }
      if (tr.toolName === "bash") {
        const exit = tr.details?.exitCode;
        if (typeof exit === "number" && exit !== 0) {
          out.push(
            makeSignal({
              id: "BASH_ERROR_EXIT",
              severity: "medium",
              description: `Bash command exited with non-zero status (${exit}).`,
              evidence: `Entry ${e.id}: bash exitCode=${exit}`,
              entryIds: [e.id],
              recommendation: "Inspect the failed command's stderr and address the underlying cause.",
            })
          );
        }
      }
    }
  }
  return out.filter((s) => !dc.config.disabledSignalIds.includes(s.id));
}
