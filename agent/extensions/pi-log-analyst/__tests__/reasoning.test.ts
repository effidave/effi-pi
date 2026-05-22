import { test } from "node:test";
import assert from "node:assert/strict";
import * as fsp from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";
import { newSession, writeFixture } from "./fixtures/builder.ts";
import { analyseSessionLog } from "../analyse.ts";
import { defaultConfig } from "../config.ts";

async function tmpManifestPath(): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), "pla-manifest-"));
  return path.join(dir, "manifest.json");
}

test("analyse: end-to-end on a session with tool failure produces signal + recommendation + manifest update", async () => {
  const s = newSession({ sessionId: "test-session-1" })
    .user("run a tool")
    .assistant({ toolCalls: [{ name: "bash", toolCallId: "t1", arguments: { command: "false" } }] })
    .toolResult({ toolName: "bash", toolCallId: "t1", isError: true });
  const f = await writeFixture("e2e", s.build());
  const cfg = defaultConfig();
  cfg.outputDir = await fsp.mkdtemp(path.join(os.tmpdir(), "pla-out-"));
  cfg.manifestPath = await tmpManifestPath();

  const out = await analyseSessionLog(f, { config: cfg });
  assert.ok(out.result.signals.some((x) => x.id === "ERR_TOOL_FAILURE"));
  const rec = out.result.recommendations.find((r) => r.signalId === "ERR_TOOL_FAILURE");
  assert.ok(rec, "expected recommendation");
  assert.equal(rec!.concern, "tool-resilience");
  assert.equal(rec!.principle, "GAFI-6a-ii");
  assert.equal(rec!.autonomyGrade, "encouraging");
  assert.notEqual(rec!.autonomyGrade, "controlling");

  // Manifest written with lastReviewed + recurrence count = 1.
  assert.ok(out.manifestUpdated, `manifest should have been updated; error: ${out.manifestError}`);
  const m = JSON.parse(await fsp.readFile(cfg.manifestPath, "utf8"));
  assert.equal(m["tool-resilience"].lastReviewedSessionId, "test-session-1");
  assert.equal(m["tool-resilience"].signalRecurrenceCounts["ERR_TOOL_FAILURE"], 1);

  // Files written.
  assert.ok(out.jsonPath && out.mdPath);
  const md = await fsp.readFile(out.mdPath!, "utf8");
  assert.match(md, /pi-log-analyst findings/);
  assert.match(md, /ERR_TOOL_FAILURE/);
});

test("analyse: clean session produces no recommendations and writes empty findings", async () => {
  const s = newSession({ sessionId: "clean-1" })
    .user("hi")
    .assistant({ text: "hello" });
  const f = await writeFixture("clean-e2e", s.build());
  const cfg = defaultConfig();
  cfg.outputDir = await fsp.mkdtemp(path.join(os.tmpdir(), "pla-out-"));
  cfg.manifestPath = await tmpManifestPath();

  const out = await analyseSessionLog(f, { config: cfg });
  // Only info signals (none expected here).
  const actionable = out.result.signals.filter((s) => s.severity !== "info");
  assert.equal(actionable.length, 0);
  assert.equal(out.result.recommendations.length, 0);
  assert.equal(out.manifestUpdated, false);
});

test("analyse: MODEL_SWITCH is info-only and produces no recommendation", async () => {
  const s = newSession({ sessionId: "ms-1" })
    .user("x")
    .modelChange("claude-haiku-4.5")
    .assistant({ text: "ok" });
  const f = await writeFixture("ms-e2e", s.build());
  const cfg = defaultConfig();
  cfg.outputDir = await fsp.mkdtemp(path.join(os.tmpdir(), "pla-out-"));
  cfg.manifestPath = await tmpManifestPath();

  const out = await analyseSessionLog(f, { config: cfg });
  assert.ok(out.result.signals.some((x) => x.id === "MODEL_SWITCH"));
  assert.equal(out.result.recommendations.length, 0);
});

test("analyse: existing manifest with phase 'encouraging' annotates 'already applied'", async () => {
  const manifestPath = await tmpManifestPath();
  await fsp.mkdir(path.dirname(manifestPath), { recursive: true });
  await fsp.writeFile(
    manifestPath,
    JSON.stringify({
      "tool-resilience": {
        phase: "encouraging-language",
        since: "2026-01-01T00:00:00Z",
        escalationHistory: [],
        signalRecurrenceCounts: { ERR_TOOL_FAILURE: 1 },
        lastReviewedSessionId: "prev",
      },
    })
  );

  const s = newSession({ sessionId: "phase-test" })
    .user("x")
    .assistant({ toolCalls: [{ name: "bash", toolCallId: "t1" }] })
    .toolResult({ toolName: "bash", toolCallId: "t1", isError: true });
  const f = await writeFixture("phase-test", s.build());
  const cfg = defaultConfig();
  cfg.outputDir = await fsp.mkdtemp(path.join(os.tmpdir(), "pla-out-"));
  cfg.manifestPath = manifestPath;

  const out = await analyseSessionLog(f, { config: cfg });
  const rec = out.result.recommendations.find((r) => r.signalId === "ERR_TOOL_FAILURE")!;
  assert.ok(rec.notes.some((n) => /already applied/.test(n)), `expected 'already applied' note; got: ${rec.notes.join(" | ")}`);

  // Recurrence count incremented to 2.
  const m = JSON.parse(await fsp.readFile(manifestPath, "utf8"));
  assert.equal(m["tool-resilience"].signalRecurrenceCounts.ERR_TOOL_FAILURE, 2);
  assert.equal(m["tool-resilience"].lastReviewedSessionId, "phase-test");
  // Phase preserved (not modified by Phase 1 writer).
  assert.equal(m["tool-resilience"].phase, "encouraging-language");
});

test("analyse: NO LLM calls in Phase 1 (mode is deterministic)", async () => {
  const s = newSession().user("x").assistant({ text: "y" });
  const f = await writeFixture("no-llm", s.build());
  const cfg = defaultConfig();
  cfg.outputDir = await fsp.mkdtemp(path.join(os.tmpdir(), "pla-out-"));
  cfg.manifestPath = await tmpManifestPath();
  const out = await analyseSessionLog(f, { config: cfg });
  assert.equal(out.result.mode, "deterministic");
});

test("analyse: reasoning trace extractor returns thinking blocks; no REASONING_* signals", async () => {
  const s = newSession({ sessionId: "trace-1" })
    .user("verify file")
    .assistant({
      thinking: "I should check whether the file exists.",
      text: "checking now",
    });
  const f = await writeFixture("trace-e2e", s.build());
  const cfg = defaultConfig();
  cfg.outputDir = await fsp.mkdtemp(path.join(os.tmpdir(), "pla-out-"));
  cfg.manifestPath = await tmpManifestPath();

  const out = await analyseSessionLog(f, { config: cfg });
  assert.ok(!out.result.signals.some((s) => s.id.startsWith("REASONING_")));
  // The traces themselves should be parseable from the same session via extractReasoningTraces (covered separately).
});
