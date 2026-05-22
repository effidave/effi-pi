/**
 * filter.ts — Context filter for grader independence.
 *
 * The `context` event fires before each LLM call. This module slices
 * `event.messages` so:
 *   - In writer phase: LLM sees anchor + current writer work only.
 *   - In grading phase: LLM sees anchor + grader briefing onward (no writer tool calls).
 *   - In idle or first writing pass: messages are returned unmodified.
 *
 * The "anchor block" is everything before the first writing boundary. It includes
 * the session's initial setup messages and the outcome_start tool result.
 *
 * Key invariant: tool call / tool result pairs are ALWAYS kept or stripped together.
 * An orphaned call (no result) or result (no call) produces a malformed conversation.
 *
 * All message types are treated as opaque objects. The filter only inspects
 * role, content text, and toolCallId / tool_use_id fields.
 */

import type { Phase, PhaseBoundary } from "./state.ts";

// ── Opaque message type ────────────────────────────────────────────────────

// pi's AgentMessage is complex; we work with any[] and inspect field by field.
type Msg = Record<string, unknown>;

// ── Public API ─────────────────────────────────────────────────────────────

export interface FilterInput {
  messages: Msg[];
  phase: Phase;
  /** Boundaries from OutcomeRun, in order. */
  boundaries: PhaseBoundary[];
  /**
   * Set of entry IDs present in the current session branch.
   * The filter uses this to map boundary entryIds to message indices.
   */
  entryIdToIndex: Map<string, number>;
}

/**
 * Filter messages for the current phase.
 * Returns the original array reference if no filtering is needed (pass-through),
 * so callers can skip returning from the context handler.
 */
export function filterMessages(input: FilterInput): Msg[] {
  const { messages, phase, boundaries, entryIdToIndex } = input;

  // Pass-through: idle or no boundaries recorded yet.
  if (phase === "idle" || boundaries.length === 0) {
    return messages;
  }

  // Resolve boundary indices.
  const resolved = resolveBoundaries(boundaries, entryIdToIndex, messages.length);
  if (resolved.length === 0) {
    return messages; // can't filter without resolved boundaries
  }

  // Build tool-call pairs (call index → result index).
  const pairs = buildToolCallPairs(messages);

  if (phase === "writing") {
    return filterForWriting(messages, resolved, pairs);
  }

  if (phase === "grading") {
    return filterForGrading(messages, resolved, pairs);
  }

  return messages;
}

// ── Boundary resolution ────────────────────────────────────────────────────

interface ResolvedBoundary {
  phase: Phase;
  messageIndex: number;
  timestamp: number;
}

function resolveBoundaries(
  boundaries: PhaseBoundary[],
  entryIdToIndex: Map<string, number>,
  messageCount: number
): ResolvedBoundary[] {
  const resolved: ResolvedBoundary[] = [];
  for (const b of boundaries) {
    const idx = entryIdToIndex.get(b.entryId);
    if (idx !== undefined && idx >= 0 && idx < messageCount) {
      resolved.push({ phase: b.phase, messageIndex: idx, timestamp: b.timestamp });
    }
    // Silently skip boundaries not found in current message list.
    // The reconciliation on session_start should have already reset state if
    // boundaries were stale. This is a last-resort defensive skip.
  }
  return resolved;
}

// ── Tool call pair building ────────────────────────────────────────────────

interface ToolPair {
  callIdx: number;
  resultIdx: number;
  toolCallId: string;
}

function buildToolCallPairs(messages: Msg[]): ToolPair[] {
  // Map toolCallId → assistant message index (where the call was made).
  const callIdxByToolCallId = new Map<string, number>();

  const pairs: ToolPair[] = [];

  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (!m) continue;

    // Assistant messages may contain tool call blocks.
    if (m.role === "assistant") {
      const content = m.content;
      if (Array.isArray(content)) {
        for (const block of content) {
          if (!block || typeof block !== "object") continue;
          const b = block as Record<string, unknown>;
          const t = b.type as string | undefined;
          if (t === "toolCall" || t === "tool_use") {
            const id = b.id as string | undefined;
            if (id) callIdxByToolCallId.set(id, i);
          }
        }
      }
    }

    // Tool result messages.
    if (m.role === "toolResult") {
      const id =
        (m.toolCallId as string | undefined) ??
        (m.tool_use_id as string | undefined);
      if (id) {
        const callIdx = callIdxByToolCallId.get(id);
        if (callIdx !== undefined) {
          pairs.push({ callIdx, resultIdx: i, toolCallId: id });
        }
      }
    }
  }

  return pairs;
}

// ── Phase filters ──────────────────────────────────────────────────────────

/**
 * Writing phase filter (iteration > 0).
 * Keep: anchor block + last grader_complete result + current writer work.
 * Strip: all prior writer tool calls and prior grader work (except the last feedback).
 */
function filterForWriting(
  messages: Msg[],
  resolved: ResolvedBoundary[],
  pairs: ToolPair[]
): Msg[] {
  // Find the first writing boundary (start of current content window).
  const firstWritingBoundary = resolved.find((b) => b.phase === "writing");
  if (!firstWritingBoundary) return messages; // no writing boundary → pass-through

  // Anchor block: everything before the first writing boundary.
  const anchorEndIdx = firstWritingBoundary.messageIndex;

  // Find the last grading boundary (end of last grader pass = start of its result window).
  const lastGradingBoundaries = resolved.filter((b) => b.phase === "grading");
  const lastGradingBoundary = lastGradingBoundaries.at(-1);

  if (!lastGradingBoundary) {
    // First iteration — no prior grader runs. Return messages from anchor onward.
    // (This is actually the pass-through case since there's nothing to strip.)
    return messages;
  }

  // Keep: anchor block (0..anchorEndIdx-1)
  //   + messages from lastGradingBoundary onward (grader briefing + last feedback)
  //   + current writer work (already included since lastGrading is before current)
  const kept = new Set<number>();

  // Anchor block.
  for (let i = 0; i < anchorEndIdx; i++) kept.add(i);

  // Last grader run onward (this includes the grader briefing and last grader_complete result).
  for (let i = lastGradingBoundary.messageIndex; i < messages.length; i++) kept.add(i);

  return applyPairConstraints(messages, kept, pairs);
}

/**
 * Grading phase filter.
 * Keep: anchor block + grader briefing (outcome_writer_complete result) + grader's own work.
 * Strip: writer tool calls from the current iteration.
 */
function filterForGrading(
  messages: Msg[],
  resolved: ResolvedBoundary[],
  pairs: ToolPair[]
): Msg[] {
  // Find the current grading boundary (start of grader's window).
  const gradingBoundaries = resolved.filter((b) => b.phase === "grading");
  const currentGradingBoundary = gradingBoundaries.at(-1);

  if (!currentGradingBoundary) return messages; // no grading boundary yet → pass-through

  // Find the writing boundary just before this grading boundary.
  const currentWritingBoundaries = resolved.filter(
    (b) => b.phase === "writing" && b.timestamp < currentGradingBoundary.timestamp
  );
  const currentWritingBoundary = currentWritingBoundaries.at(-1);

  if (!currentWritingBoundary) return messages; // can't isolate without writing start

  const anchorEndIdx = currentWritingBoundary.messageIndex;
  const graderStartIdx = currentGradingBoundary.messageIndex;

  const kept = new Set<number>();

  // Anchor block (0..anchorEndIdx-1).
  for (let i = 0; i < anchorEndIdx; i++) kept.add(i);

  // Grader's window (graderStartIdx..end).
  for (let i = graderStartIdx; i < messages.length; i++) kept.add(i);

  return applyPairConstraints(messages, kept, pairs);
}

// ── Pair constraint enforcement ────────────────────────────────────────────

/**
 * Ensure tool-call/result pairs are never split.
 * If a call is kept but its result is stripped (or vice versa), add both to kept.
 * Strip pairs where neither message is in kept.
 */
function applyPairConstraints(
  messages: Msg[],
  kept: Set<number>,
  pairs: ToolPair[]
): Msg[] {
  // For each pair: if one end is kept, keep both.
  for (const { callIdx, resultIdx } of pairs) {
    const callKept = kept.has(callIdx);
    const resultKept = kept.has(resultIdx);
    if (callKept !== resultKept) {
      kept.add(callIdx);
      kept.add(resultIdx);
    }
  }

  // Build filtered array preserving order.
  const filtered: Msg[] = [];
  for (let i = 0; i < messages.length; i++) {
    if (kept.has(i) && messages[i]) {
      filtered.push(messages[i]!);
    }
  }

  // If nothing was removed, return original reference for efficiency.
  if (filtered.length === messages.length) return messages;
  return filtered;
}
