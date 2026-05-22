/**
 * filter.test.ts — Tests for context filter (grader independence).
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import { filterMessages, type FilterInput } from "../filter.ts";
import type { PhaseBoundary } from "../state.ts";

// ── Helpers ────────────────────────────────────────────────────────────────

type Msg = Record<string, unknown>;

function userMsg(id: string, text: string): Msg {
  return { role: "user", id, content: [{ type: "text", text }] };
}

function assistantMsg(id: string, text: string, toolCalls: { id: string; name: string }[] = []): Msg {
  const content: unknown[] = [{ type: "text", text }];
  for (const tc of toolCalls) {
    content.push({ type: "toolCall", id: tc.id, name: tc.name });
  }
  return { role: "assistant", id, content };
}

function toolResultMsg(id: string, toolCallId: string, text: string): Msg {
  return { role: "toolResult", id, toolCallId, content: [{ type: "text", text }] };
}

function boundary(phase: "writing" | "grading", entryId: string, ts = 1000): PhaseBoundary {
  return { phase, entryId, timestamp: ts };
}

function makeEntryIdToIndex(messages: Msg[]): Map<string, number> {
  const map = new Map<string, number>();
  messages.forEach((m, i) => {
    if (typeof m.id === "string") map.set(m.id, i);
  });
  return map;
}

function makeInput(
  messages: Msg[],
  phase: "idle" | "writing" | "grading",
  boundaries: PhaseBoundary[]
): FilterInput {
  return {
    messages,
    phase,
    boundaries,
    entryIdToIndex: makeEntryIdToIndex(messages),
  };
}

// ── Tests ──────────────────────────────────────────────────────────────────

describe("filterMessages — idle / no boundaries", () => {
  it("pass-through when phase is idle", () => {
    const messages = [userMsg("u1", "hello"), assistantMsg("a1", "hi")];
    const input = makeInput(messages, "idle", []);
    const result = filterMessages(input);
    assert.equal(result, messages); // same reference = no allocation
  });

  it("pass-through when boundaries is empty", () => {
    const messages = [userMsg("u1", "task"), assistantMsg("a1", "ok")];
    const input = makeInput(messages, "writing", []);
    const result = filterMessages(input);
    assert.equal(result, messages);
  });

  it("pass-through when boundaries cannot be resolved", () => {
    const messages = [userMsg("u1", "task")];
    const input = makeInput(messages, "writing", [boundary("writing", "unknown-id")]);
    const result = filterMessages(input);
    assert.equal(result, messages);
  });
});

describe("filterMessages — anchor preservation", () => {
  it("always keeps messages before the first writing boundary", () => {
    const messages = [
      userMsg("u0", "system setup"),    // idx 0 — anchor
      assistantMsg("a0", "setup ok"),   // idx 1 — anchor
      userMsg("u1", "outcome start"),   // idx 2 — outcome_start = writing boundary
      assistantMsg("a1", "writer work"), // idx 3 — writer (stripped in grader phase)
    ];
    // Writing boundary at idx 2; grading boundary at idx 3
    const input = makeInput(messages, "grading", [
      boundary("writing", "u1", 100),
      boundary("grading", "a1", 200),
    ]);
    const result = filterMessages(input);
    // Anchor (0,1) + grader start (3+) kept; writer work between anchor and grader start = none in this case
    assert.ok(result.some((m) => m.id === "u0"), "anchor message preserved");
    assert.ok(result.some((m) => m.id === "a0"), "anchor message preserved");
  });
});

describe("filterMessages — grading phase", () => {
  it("strips writer tool calls from current iteration", () => {
    const messages = [
      userMsg("u0", "anchor"),          // idx 0 — anchor
      userMsg("u1", "writing start"),   // idx 1 — writing boundary
      assistantMsg("a1", "writer work", [{ id: "tc1", name: "write" }]), // idx 2 — writer
      toolResultMsg("tr1", "tc1", "ok"), // idx 3 — writer tool result
      assistantMsg("a2", "done"),        // idx 4 — writer completes
      userMsg("u2", "grading start"),   // idx 5 — grading boundary
      assistantMsg("a3", "grader work"), // idx 6 — grader
    ];
    const input = makeInput(messages, "grading", [
      boundary("writing", "u1", 100),
      boundary("grading", "u2", 200),
    ]);
    const result = filterMessages(input);

    // Anchor (idx 0) kept.
    assert.ok(result.some((m) => m.id === "u0"));
    // Writer messages (idx 2, 3, 4) stripped.
    assert.ok(!result.some((m) => m.id === "a1"), "writer assistant stripped");
    assert.ok(!result.some((m) => m.id === "tr1"), "writer tool result stripped");
    assert.ok(!result.some((m) => m.id === "a2"), "writer final message stripped");
    // Grader messages (idx 5, 6) kept.
    assert.ok(result.some((m) => m.id === "u2"), "grading boundary kept");
    assert.ok(result.some((m) => m.id === "a3"), "grader work kept");
  });

  it("orphan prevention: keeps both call and result if only one would be kept", () => {
    const messages = [
      userMsg("u0", "anchor"),           // idx 0
      userMsg("u1", "writing start"),    // idx 1 — writing boundary
      // Assistant message with a tool call that spans writer→grader boundary
      assistantMsg("a1", "call", [{ id: "tc1", name: "outcome_writer_complete" }]), // idx 2 — writer
      toolResultMsg("tr1", "tc1", "briefing"), // idx 3 — grader boundary (result of writer complete)
      assistantMsg("a2", "grader work"), // idx 4 — grader
    ];
    // Writing boundary = u1, grading boundary = tr1
    const input = makeInput(messages, "grading", [
      boundary("writing", "u1", 100),
      boundary("grading", "tr1", 200),
    ]);
    const result = filterMessages(input);

    // The assistant call (idx 2) and result (idx 3) are a pair spanning the boundary.
    // Both should be kept (pair constraint) OR both stripped (if pair is entirely in writer range).
    // In this case tr1 is the grader start so it's in "grader" kept range.
    // The call a1 should also be kept due to pair constraint.
    assert.ok(result.some((m) => m.id === "tr1"), "grader briefing kept");
    // Due to pair constraint, the call must also be kept.
    assert.ok(result.some((m) => m.id === "a1"), "paired call kept with result");
  });
});

describe("filterMessages — writing phase (iteration > 0)", () => {
  it("keeps anchor + last grader feedback + current writer work", () => {
    const messages = [
      userMsg("u0", "anchor"),           // idx 0 — anchor
      userMsg("u1", "writing start"),    // idx 1 — first writing boundary
      assistantMsg("a1", "old write"),   // idx 2 — first writer work (stripped)
      userMsg("u2", "grading start"),    // idx 3 — first grading boundary
      assistantMsg("a2", "grader work"), // idx 4 — grader work
      toolResultMsg("tr2", "tc2", "feedback"), // idx 5 — grader_complete result
      userMsg("u3", "writing 2 start"),  // idx 6 — second writing boundary (current)
      assistantMsg("a3", "new write"),   // idx 7 — current writer work (kept)
    ];
    const input = makeInput(messages, "writing", [
      boundary("writing", "u1", 100),
      boundary("grading", "u2", 200),
      boundary("writing", "u3", 300),
    ]);
    const result = filterMessages(input);

    // Anchor (idx 0) kept.
    assert.ok(result.some((m) => m.id === "u0"), "anchor kept");
    // Old writer work stripped.
    assert.ok(!result.some((m) => m.id === "a1"), "old writer stripped");
    // Last grader boundary onward kept.
    assert.ok(result.some((m) => m.id === "u2"), "grading start kept");
    assert.ok(result.some((m) => m.id === "a2"), "grader work kept");
    assert.ok(result.some((m) => m.id === "u3"), "writing 2 start kept");
    assert.ok(result.some((m) => m.id === "a3"), "current writer work kept");
  });

  it("pass-through for first iteration (no prior grader run)", () => {
    const messages = [
      userMsg("u0", "anchor"),
      userMsg("u1", "writing start"),
      assistantMsg("a1", "writer work"),
    ];
    const input = makeInput(messages, "writing", [
      boundary("writing", "u1", 100),
    ]);
    // No grading boundary → pass-through
    const result = filterMessages(input);
    assert.equal(result, messages);
  });
});
