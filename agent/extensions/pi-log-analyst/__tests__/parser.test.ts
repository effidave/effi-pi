import { test } from "node:test";
import assert from "node:assert/strict";
import { newSession, writeFixture } from "./fixtures/builder.ts";
import { parseSession } from "../ingestion/parser.ts";

test("parser: empty file produces empty context with info warning", async () => {
  const f = await writeFixture("empty", "");
  const ctx = await parseSession(f, {});
  assert.equal(ctx.entries.length, 0);
  assert.equal(ctx.branch.length, 0);
  assert.ok(ctx.parseWarnings.some((w) => /Empty session/.test(w.message)));
});

test("parser: header only", async () => {
  const s = newSession({ sessionId: "abc" });
  const f = await writeFixture("header-only", s.build());
  const ctx = await parseSession(f, {});
  assert.equal(ctx.header.id, "abc");
  assert.equal(ctx.entries.length, 0);
  assert.equal(ctx.branch.length, 0);
});

test("parser: linear branch resolves correctly", async () => {
  const s = newSession()
    .user("hello")
    .assistant({ text: "hi", thinking: "let me reply" });
  const f = await writeFixture("linear", s.build());
  const ctx = await parseSession(f, {});
  assert.equal(ctx.branch.length, 2);
  assert.equal(ctx.traces.length, 1);
  assert.equal(ctx.traces[0].text, "let me reply");
});

test("parser: traversal walks through custom_message entries", async () => {
  const s = newSession();
  s.user("hi");
  s.assistant({ text: "first" });
  // Inject a steer-like custom_message; subsequent assistant message has parentId pointing at it.
  s.customMessage();
  s.assistant({ text: "second" });
  const f = await writeFixture("steer", s.build());
  const ctx = await parseSession(f, {});
  // Branch should include both assistant messages and the user message — 3 conversation entries.
  const msgs = ctx.branch.filter((e: any) => e.type === "message");
  assert.equal(msgs.length, 3);
});

test("parser: malformed JSON line emits warning but continues", async () => {
  const s = newSession();
  s.user("hi");
  s.assistant({ text: "ok" });
  const f = await writeFixture("malformed", s.build() + "{this is not json}\n");
  const ctx = await parseSession(f, {});
  assert.ok(ctx.parseWarnings.some((w) => /Malformed JSON/.test(w.message)));
  assert.equal(ctx.branch.length, 2);
});

test("parser: concern-state custom entries populate concernPhases", async () => {
  const s = newSession()
    .user("go")
    .customConcernState("testing", "encouraging-language")
    .assistant({ text: "ok" });
  const f = await writeFixture("concern", s.build());
  const ctx = await parseSession(f, {});
  assert.equal(ctx.concernPhases["testing"]?.phase, "encouraging-language");
});

test("parser: tool call → result join via toolCallId", async () => {
  const s = newSession()
    .user("run ls")
    .assistant({ toolCalls: [{ name: "bash", toolCallId: "tc1", arguments: { command: "ls" } }] })
    .toolResult({ toolName: "bash", toolCallId: "tc1", details: { exitCode: 0 } });
  const f = await writeFixture("join", s.build());
  const ctx = await parseSession(f, {});
  assert.ok(ctx.toolCallById.has("tc1"));
  assert.equal(ctx.toolCallById.get("tc1")?.toolName, "bash");
});

test("parser: multiple leaves selects most recent and warns", async () => {
  // Build manually: two messages with no parent (both look like roots), no descendants.
  const lines = [
    JSON.stringify({ type: "session", id: "s1", timestamp: "2026-01-01T00:00:00Z", version: 3 }),
    JSON.stringify({ type: "message", id: "m1", parentId: null, timestamp: "2026-01-01T00:00:01Z", message: { role: "user", content: "a" } }),
    JSON.stringify({ type: "message", id: "m2", parentId: null, timestamp: "2026-01-01T00:00:05Z", message: { role: "user", content: "b" } }),
  ].join("\n") + "\n";
  const f = await writeFixture("multi-leaf", lines);
  const ctx = await parseSession(f, {});
  assert.ok(ctx.parseWarnings.some((w) => /Multiple leaf candidates/.test(w.message)));
  // The most recent leaf is m2; its branch is just [m2].
  assert.equal(ctx.branch.length, 1);
  assert.equal((ctx.branch[0] as any).id, "m2");
});
