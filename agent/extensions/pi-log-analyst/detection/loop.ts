// Loop detectors (LOOP_TOOL_REPEAT, LOOP_STALL).
// LOOP_TOOL_REPEAT: ≥ loopRepeatThreshold consecutive identical (toolName, canonicalArgs) entries on the branch.
// LOOP_STALL: ≥ stallTurnThreshold consecutive assistant turns with no productive tool call,
//             AND at least one tool call has occurred earlier in the (post-compaction) branch.
//             Counter resets on a successful productive tool call; failed calls do not reset.
//             Compaction boundary: counter starts at session start or firstKeptEntryId of the most recent compaction.

import type {
  Signal,
  AssistantMessage,
  ToolCallBlock,
  ToolResultMessage,
  ParsedEntry,
} from "../types.ts";
import { makeSignal, type DetectorContext } from "./base.ts";

const DEFAULT_PRODUCTIVE_TOOLS = new Set(["write", "edit", "read", "bash"]);

function canonicalArgs(args: unknown): string {
  return JSON.stringify(sortKeysDeep(args));
}
function sortKeysDeep(v: any): any {
  if (Array.isArray(v)) return v.map(sortKeysDeep);
  if (v && typeof v === "object") {
    const keys = Object.keys(v).sort();
    const out: any = {};
    for (const k of keys) out[k] = sortKeysDeep(v[k]);
    return out;
  }
  return v;
}

interface CallSeqEntry {
  entryId: string;
  toolName: string;
  argsCanonical: string;
}

export function detectLoops(dc: DetectorContext): Signal[] {
  const out: Signal[] = [];
  const branch = dc.ctx.branch;
  const productive = new Set([
    ...DEFAULT_PRODUCTIVE_TOOLS,
    ...dc.config.additionalProductiveTools,
  ]);

  // Determine compaction boundary index.
  let startIndex = 0;
  for (let i = branch.length - 1; i >= 0; i--) {
    const e = branch[i];
    if (e.type === "compaction") {
      const firstKept = (e as any).firstKeptEntryId as string | undefined;
      if (firstKept) {
        const idx = branch.findIndex((x) => (x as any).id === firstKept);
        if (idx >= 0) startIndex = idx;
        else startIndex = i + 1;
      } else {
        startIndex = i + 1;
      }
      break;
    }
  }

  // Build sequence of toolName+args pairs for LOOP_TOOL_REPEAT, plus per-turn productive tracking.
  const callSeq: CallSeqEntry[] = [];
  // turnHadProductive[turnIndex] = true if any productive tool call in that assistant message resulted in a successful productive result.
  // For LOOP_TOOL_REPEAT we look at consecutive identical calls regardless of success.

  const toolCallIdToProductiveSuccess = new Map<string, boolean>();
  // Walk toolResults to mark whether the called tool succeeded.
  for (let i = startIndex; i < branch.length; i++) {
    const e = branch[i];
    if (e.type !== "message") continue;
    const msg = e.message;
    if (!msg || msg.role !== "toolResult") continue;
    const tr = msg as ToolResultMessage;
    const tcInfo = dc.ctx.toolCallById.get(tr.toolCallId);
    if (!tcInfo) continue;
    if (!productive.has(tcInfo.toolName)) continue;
    let success = !tr.isError;
    if (tcInfo.toolName === "bash") {
      const exit = tr.details?.exitCode;
      if (typeof exit === "number" && exit !== 0) success = false;
    }
    if (success) toolCallIdToProductiveSuccess.set(tr.toolCallId, true);
  }

  // Walk assistant messages to build callSeq and stall counter.
  let stallCounter = 0;
  let anyToolCallSeenInWindow = false;
  let stallStartTurnEntryId: string | null = null;
  const stallEntries: string[] = [];
  for (let i = startIndex; i < branch.length; i++) {
    const e = branch[i];
    if (e.type !== "message") continue;
    const msg = e.message;
    if (!msg || msg.role !== "assistant") continue;
    const am = msg as AssistantMessage;
    const blocks = Array.isArray(am.content) ? am.content : [];
    let hadAnyToolCall = false;
    let hadProductiveSuccess = false;
    for (const b of blocks) {
      if (!b || (b as any).type !== "toolCall") continue;
      const tc = b as ToolCallBlock;
      hadAnyToolCall = true;
      anyToolCallSeenInWindow = true;
      callSeq.push({
        entryId: e.id,
        toolName: tc.name,
        argsCanonical: canonicalArgs(tc.arguments ?? tc.input ?? {}),
      });
      if (productive.has(tc.name)) {
        const cid = tc.toolCallId ?? tc.id;
        if (cid && toolCallIdToProductiveSuccess.get(cid)) hadProductiveSuccess = true;
      }
    }
    if (hadProductiveSuccess) {
      stallCounter = 0;
      stallStartTurnEntryId = null;
      stallEntries.length = 0;
    } else {
      stallCounter += 1;
      if (stallStartTurnEntryId === null) stallStartTurnEntryId = e.id;
      stallEntries.push(e.id);
    }
    if (stallCounter >= dc.config.stallTurnThreshold && anyToolCallSeenInWindow) {
      out.push(
        makeSignal({
          id: "LOOP_STALL",
          severity: "medium",
          description: `Assistant produced ${stallCounter} consecutive turns with no successful productive tool call.`,
          evidence: `Stall starting at entry ${stallStartTurnEntryId}; ${stallCounter} unproductive turns.`,
          entryIds: stallEntries.slice(),
          recommendation:
            "The model may be stuck. Consider clarifying the task, summarising progress, or breaking the work into smaller steps.",
        })
      );
      // Reset to avoid duplicate signals every subsequent turn within the same stall.
      stallCounter = 0;
      stallStartTurnEntryId = null;
      stallEntries.length = 0;
    }
  }

  // LOOP_TOOL_REPEAT: sliding window over callSeq.
  const k = dc.config.loopRepeatThreshold;
  if (callSeq.length >= k) {
    let runStart = 0;
    for (let i = 1; i <= callSeq.length; i++) {
      const prev = callSeq[i - 1];
      const here = callSeq[i];
      const matches =
        i < callSeq.length &&
        prev.toolName === here.toolName &&
        prev.argsCanonical === here.argsCanonical;
      if (!matches) {
        const runLen = i - runStart;
        if (runLen >= k) {
          const slice = callSeq.slice(runStart, i);
          out.push(
            makeSignal({
              id: "LOOP_TOOL_REPEAT",
              severity: "medium",
              description: `Tool \`${slice[0].toolName}\` called ${runLen} times consecutively with identical arguments.`,
              evidence: `Calls in entries: ${slice.map((s) => s.entryId).join(", ")}`,
              entryIds: slice.map((s) => s.entryId),
              recommendation:
                "Repeating the same call won't change the result. Vary the inputs, try a different tool, or summarise what's known.",
            })
          );
        }
        runStart = i;
      }
    }
  }

  return out.filter((s) => !dc.config.disabledSignalIds.includes(s.id));
}
