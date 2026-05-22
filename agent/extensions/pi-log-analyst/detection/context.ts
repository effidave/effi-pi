// Context / cost / model / thinking-level detectors.
// CONTEXT_NEAR_LIMIT: most recent assistant message's usage.input > fraction * resolved context window
// CONTEXT_COMPACTED: at least one compaction entry on the branch
// COST_HIGH: total estimated cost > costThreshold
// THINKING_OFF: thinking_level set to "off" AND at least one ERR_* signal occurs after on the branch
// MODEL_SWITCH: model changed mid-session

import type { Signal, AssistantMessage } from "../types.ts";
import { makeSignal, type DetectorContext } from "./base.ts";

export function detectContextAndCost(dc: DetectorContext): Signal[] {
  const out: Signal[] = [];
  const ctx = dc.ctx;

  // CONTEXT_NEAR_LIMIT
  if (
    ctx.contextWindowTokens &&
    typeof ctx.lastTurnInputTokens === "number" &&
    ctx.lastTurnInputTokens > ctx.contextWindowTokens * dc.config.contextWindowFraction
  ) {
    const fraction = (ctx.lastTurnInputTokens / ctx.contextWindowTokens) * 100;
    // Find the entryId of the most recent assistant message.
    let lastAssistantId = "";
    for (let i = ctx.branch.length - 1; i >= 0; i--) {
      const e = ctx.branch[i];
      if (e.type === "message" && (e.message as any)?.role === "assistant") {
        lastAssistantId = e.id;
        break;
      }
    }
    out.push(
      makeSignal({
        id: "CONTEXT_NEAR_LIMIT",
        severity: "medium",
        description: `Most recent input is ${fraction.toFixed(0)}% of the model's context window.`,
        evidence: `${ctx.lastTurnInputTokens} / ${ctx.contextWindowTokens} tokens at threshold ${dc.config.contextWindowFraction}`,
        entryIds: lastAssistantId ? [lastAssistantId] : [],
        recommendation: "Compact context or move detail into files referenced by path.",
      })
    );
  }

  // CONTEXT_COMPACTED
  const compactionIds: string[] = [];
  for (const e of ctx.branch) if (e.type === "compaction") compactionIds.push(e.id);
  if (compactionIds.length > 0) {
    out.push(
      makeSignal({
        id: "CONTEXT_COMPACTED",
        severity: "info",
        description: `Session was compacted ${compactionIds.length} time(s) — earlier context may be lost.`,
        evidence: `Compaction entries: ${compactionIds.join(", ")}`,
        entryIds: compactionIds,
        recommendation: "Be aware that pre-compaction context is summarised; verify assumptions if needed.",
      })
    );
  }

  // COST_HIGH
  if (ctx.usageSummary.estimatedCostUsd > dc.config.costThreshold) {
    out.push(
      makeSignal({
        id: "COST_HIGH",
        severity: "info",
        description: `Estimated session cost $${ctx.usageSummary.estimatedCostUsd.toFixed(2)} exceeds threshold $${dc.config.costThreshold.toFixed(2)}.`,
        evidence: `Total: in=${ctx.usageSummary.totalInput}, out=${ctx.usageSummary.totalOutput}, cost=$${ctx.usageSummary.estimatedCostUsd.toFixed(4)}`,
        entryIds: [],
        recommendation: "Consider whether this work could have been done in a cheaper tier or with fewer round-trips.",
      })
    );
  }

  // THINKING_OFF (with subsequent ERR_*)
  for (let i = 0; i < ctx.branch.length; i++) {
    const e = ctx.branch[i];
    if (e.type !== "thinking_level_change") continue;
    if (e.thinkingLevel !== "off") continue;
    let subsequentError = false;
    for (let j = i + 1; j < ctx.branch.length; j++) {
      const f = ctx.branch[j];
      if (f.type !== "message") continue;
      const msg = f.message;
      if (!msg) continue;
      if (msg.role === "assistant") {
        const am = msg as AssistantMessage;
        if (am.stopReason === "error" || am.stopReason === "length") {
          subsequentError = true;
          break;
        }
      }
      if (msg.role === "toolResult" && (msg as any).isError) {
        subsequentError = true;
        break;
      }
    }
    if (subsequentError) {
      out.push(
        makeSignal({
          id: "THINKING_OFF",
          severity: "medium",
          description: "Thinking level was set to 'off' and an error occurred subsequently in the session.",
          evidence: `thinking_level_change at entry ${e.id}; subsequent ERR_* signal detected.`,
          entryIds: [e.id],
          recommendation: "Consider enabling thinking for complex tasks; the model's reasoning may help avoid the error.",
        })
      );
      break; // one signal is enough
    }
  }

  // MODEL_SWITCH
  if (ctx.modelHistory.length > 0) {
    out.push(
      makeSignal({
        id: "MODEL_SWITCH",
        severity: "info",
        description: `Model changed ${ctx.modelHistory.length} time(s) during the session.`,
        evidence: ctx.modelHistory
          .map((m) => `${m.timestamp}: ${m.provider}/${m.modelId}`)
          .join("; "),
        entryIds: ctx.modelHistory.map((m) => m.entryId),
        recommendation: "Informational only.",
      })
    );
  }

  return out.filter((s) => !dc.config.disabledSignalIds.includes(s.id));
}
