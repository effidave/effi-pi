import { test } from "node:test";
import assert from "node:assert/strict";
import { newSession, writeFixture } from "./fixtures/builder.ts";
import { parseSession } from "../ingestion/parser.ts";
import { runDetectors } from "../detection/index.ts";

const baseConfig = {
  loopRepeatThreshold: 3,
  stallTurnThreshold: 4,
  additionalProductiveTools: [],
  costThreshold: 0.5,
  contextWindowFraction: 0.8,
  disabledSignalIds: [] as string[],
};

async function detect(s: ReturnType<typeof newSession>, name: string) {
  const f = await writeFixture(name, s.build());
  const ctx = await parseSession(f, { contextWindowOverrides: {} });
  return { ctx, signals: runDetectors({ ctx, config: baseConfig }) };
}

test("detect: ERR_TOOL_FAILURE", async () => {
  const s = newSession()
    .user("run")
    .assistant({ toolCalls: [{ name: "bash", toolCallId: "t1" }] })
    .toolResult({ toolName: "bash", toolCallId: "t1", isError: true });
  const { signals } = await detect(s, "err-tool");
  assert.ok(signals.some((x) => x.id === "ERR_TOOL_FAILURE" && x.severity === "high"));
});

test("detect: ERR_STOP_REASON_ERROR and ERR_STOP_REASON_LENGTH", async () => {
  const s1 = newSession().user("x").assistant({ text: "", stopReason: "error", errorMessage: "boom" });
  const r1 = await detect(s1, "err-stop");
  assert.ok(r1.signals.some((x) => x.id === "ERR_STOP_REASON_ERROR"));

  const s2 = newSession().user("x").assistant({ text: "long", stopReason: "length" });
  const r2 = await detect(s2, "err-len");
  assert.ok(r2.signals.some((x) => x.id === "ERR_STOP_REASON_LENGTH"));
});

test("detect: BASH_ERROR_EXIT", async () => {
  const s = newSession()
    .user("run")
    .assistant({ toolCalls: [{ name: "bash", toolCallId: "t1", arguments: { command: "false" } }] })
    .toolResult({ toolName: "bash", toolCallId: "t1", details: { exitCode: 1 } });
  const { signals } = await detect(s, "bash-exit");
  assert.ok(signals.some((x) => x.id === "BASH_ERROR_EXIT"));
});

test("detect: LOOP_TOOL_REPEAT triggers at 3 identical calls", async () => {
  const s = newSession().user("loop");
  for (let i = 0; i < 3; i++) {
    s.assistant({ toolCalls: [{ name: "bash", toolCallId: `t${i}`, arguments: { command: "ls" } }] });
    s.toolResult({ toolName: "bash", toolCallId: `t${i}`, details: { exitCode: 0 } });
  }
  const { signals } = await detect(s, "loop-repeat");
  const sig = signals.find((x) => x.id === "LOOP_TOOL_REPEAT");
  assert.ok(sig, "expected LOOP_TOOL_REPEAT");
  assert.ok(sig!.entryIds.length >= 3);
});

test("detect: LOOP_TOOL_REPEAT does NOT trigger if args differ", async () => {
  const s = newSession().user("loop");
  for (let i = 0; i < 3; i++) {
    s.assistant({ toolCalls: [{ name: "bash", toolCallId: `t${i}`, arguments: { command: `echo ${i}` } }] });
    s.toolResult({ toolName: "bash", toolCallId: `t${i}`, details: { exitCode: 0 } });
  }
  const { signals } = await detect(s, "no-loop-repeat");
  assert.ok(!signals.some((x) => x.id === "LOOP_TOOL_REPEAT"));
});

test("detect: LOOP_STALL after 4 unproductive turns following a tool call", async () => {
  const s = newSession().user("start");
  // first turn does productive work
  s.assistant({ toolCalls: [{ name: "bash", toolCallId: "t0", arguments: { command: "ls" } }] });
  s.toolResult({ toolName: "bash", toolCallId: "t0", details: { exitCode: 0 } });
  // 4 turns with no tool call
  for (let i = 0; i < 4; i++) s.assistant({ text: `thinking ${i}` });
  const { signals } = await detect(s, "stall");
  assert.ok(signals.some((x) => x.id === "LOOP_STALL"));
});

test("detect: LOOP_STALL does NOT trigger before any tool call", async () => {
  const s = newSession().user("start");
  for (let i = 0; i < 5; i++) s.assistant({ text: `thinking ${i}` });
  const { signals } = await detect(s, "no-stall");
  assert.ok(!signals.some((x) => x.id === "LOOP_STALL"));
});

test("detect: CONTEXT_NEAR_LIMIT when input > 80% of resolved window", async () => {
  const s = newSession()
    .user("x")
    .assistant({ usage: { input: 170000, output: 100, costUsd: 0.01 }, model: "claude-sonnet-4.6" });
  const { signals } = await detect(s, "ctx-near");
  assert.ok(signals.some((x) => x.id === "CONTEXT_NEAR_LIMIT"));
});

test("detect: CONTEXT_COMPACTED on compaction entry", async () => {
  const s = newSession()
    .user("x")
    .assistant({ text: "old work" })
    .compaction({ summary: "compressed" })
    .user("continue")
    .assistant({ text: "new work" });
  const { signals } = await detect(s, "compacted");
  assert.ok(signals.some((x) => x.id === "CONTEXT_COMPACTED"));
});

test("detect: COST_HIGH when total cost > threshold", async () => {
  const s = newSession()
    .user("x")
    .assistant({ usage: { input: 1000, output: 1000, costUsd: 0.6 } });
  const { signals } = await detect(s, "cost");
  assert.ok(signals.some((x) => x.id === "COST_HIGH"));
});

test("detect: THINKING_OFF + subsequent error", async () => {
  const s = newSession()
    .user("x")
    .thinkingLevel("off")
    .assistant({ toolCalls: [{ name: "bash", toolCallId: "t1" }] })
    .toolResult({ toolName: "bash", toolCallId: "t1", isError: true });
  const { signals } = await detect(s, "thinking-off");
  assert.ok(signals.some((x) => x.id === "THINKING_OFF"));
});

test("detect: MODEL_SWITCH on model_change entry", async () => {
  const s = newSession()
    .user("x")
    .modelChange("claude-haiku-4.5")
    .assistant({ text: "switched" });
  const { signals } = await detect(s, "model-switch");
  assert.ok(signals.some((x) => x.id === "MODEL_SWITCH"));
});

test("detect: clean session produces no non-info signals (no false positives)", async () => {
  const s = newSession()
    .user("hi")
    .assistant({ toolCalls: [{ name: "bash", toolCallId: "t1", arguments: { command: "ls" } }] })
    .toolResult({ toolName: "bash", toolCallId: "t1", details: { exitCode: 0 } })
    .assistant({ text: "done" });
  const { signals } = await detect(s, "clean");
  const nonInfo = signals.filter((x) => x.severity !== "info");
  assert.equal(nonInfo.length, 0, `unexpected signals: ${nonInfo.map((s) => s.id).join(",")}`);
});

test("detect: NO REASONING_* signals are emitted in Phase 1 (negative)", async () => {
  const s = newSession()
    .user("verify file")
    .assistant({ thinking: "I should check whether the file exists. Let me verify. I'm not sure.", text: "ok" });
  const { signals } = await detect(s, "no-reasoning");
  assert.ok(!signals.some((x) => x.id.startsWith("REASONING_")));
});
