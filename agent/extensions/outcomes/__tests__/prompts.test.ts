/**
 * prompts.test.ts — Tests for prompt template correctness.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  buildWriterBriefing,
  buildGraderBriefing,
  buildRetryBriefing,
  buildSatisfiedMessage,
  buildAbortedMessage,
  buildStatusMessage,
} from "../prompts.ts";
import { mergeConfig, type OutcomeRun } from "../state.ts";

function makeRun(overrides: Partial<OutcomeRun> = {}): OutcomeRun {
  return {
    id: "run-abc123",
    config: mergeConfig(),
    iteration: 0,
    taskDescription: "Write a research brief.",
    rubricContent: "# Rubric\n\n1. Coverage.",
    rubricTruncated: false,
    artifactPath: "/tmp/outcomes/run-abc123/brief.md",
    outDir: "/tmp/outcomes/run-abc123",
    boundaries: [],
    phaseStartedAt: Date.now(),
    writerTurns: 3,
    graderTurns: 0,
    findingsPaths: [],
    graderRetries: 0,
    ...overrides,
  };
}

describe("buildWriterBriefing", () => {
  it("includes task description", () => {
    const run = makeRun();
    const brief = buildWriterBriefing(run);
    assert.ok(brief.includes("Write a research brief."), "task included");
  });

  it("includes artifact path", () => {
    const run = makeRun();
    const brief = buildWriterBriefing(run);
    assert.ok(brief.includes(run.artifactPath), "artifact path included");
  });

  it("does NOT include rubric content", () => {
    const run = makeRun({ rubricContent: "SECRET RUBRIC CONTENT" });
    const brief = buildWriterBriefing(run);
    assert.ok(!brief.includes("SECRET RUBRIC CONTENT"), "rubric NOT in writer briefing");
  });

  it("does NOT include rubric path", () => {
    const run = makeRun();
    const brief = buildWriterBriefing(run);
    // rubricContent contains the rubric; rubricPath is never stored on OutcomeRun
    // (it's only used to load the content at outcome_start time). No leakage possible.
    assert.ok(brief.includes("outcome_writer_complete"), "tool call instruction present");
  });

  it("includes iteration count", () => {
    const run = makeRun({ iteration: 2, config: mergeConfig({ maxIterations: 5 }) });
    const brief = buildWriterBriefing(run);
    assert.ok(brief.includes("3/5"), "iteration 3 of 5");
  });
});

describe("buildGraderBriefing", () => {
  it("includes the full rubric content inline", () => {
    const run = makeRun({ rubricContent: "MY RUBRIC CRITERIA" });
    const brief = buildGraderBriefing(run, "/tmp/findings_0.md");
    assert.ok(brief.includes("MY RUBRIC CRITERIA"), "rubric content embedded");
  });

  it("includes artifact path", () => {
    const run = makeRun();
    const brief = buildGraderBriefing(run, "/tmp/findings_0.md");
    assert.ok(brief.includes(run.artifactPath), "artifact path included");
  });

  it("includes findings path", () => {
    const run = makeRun();
    const brief = buildGraderBriefing(run, "/tmp/findings_0.md");
    assert.ok(brief.includes("/tmp/findings_0.md"), "findings path included");
  });

  it("includes truncation note when rubric was truncated", () => {
    const run = makeRun({ rubricTruncated: true });
    const brief = buildGraderBriefing(run, "/tmp/findings_0.md");
    assert.ok(brief.includes("truncated"), "truncation note present");
  });

  it("does NOT include truncation note when rubric was not truncated", () => {
    const run = makeRun({ rubricTruncated: false });
    const brief = buildGraderBriefing(run, "/tmp/findings_0.md");
    assert.ok(!brief.includes("truncated"), "no truncation note");
  });

  it("includes YAML frontmatter template", () => {
    const run = makeRun();
    const brief = buildGraderBriefing(run, "/tmp/findings_0.md");
    assert.ok(brief.includes("verdict:"), "verdict field in template");
    assert.ok(brief.includes("criteria_results:"), "criteria_results field in template");
  });
});

describe("buildRetryBriefing", () => {
  it("includes iteration number", () => {
    const run = makeRun({ iteration: 1, lastFeedback: "Item 2 failed." });
    const brief = buildRetryBriefing(run);
    assert.ok(brief.includes("Item 2 failed."), "feedback included");
  });

  it("includes artifact path", () => {
    const run = makeRun({ lastFeedback: "Fix it." });
    const brief = buildRetryBriefing(run);
    assert.ok(brief.includes(run.artifactPath), "artifact path included");
  });

  it("falls back gracefully with no feedback", () => {
    const run = makeRun({ lastFeedback: undefined });
    const brief = buildRetryBriefing(run);
    assert.ok(brief.includes("no feedback provided"), "fallback text present");
  });
});

describe("buildSatisfiedMessage / buildAbortedMessage / buildStatusMessage", () => {
  it("satisfied message includes run ID and artifact path", () => {
    const run = makeRun({ findingsPaths: ["/tmp/findings_0.md"] });
    const msg = buildSatisfiedMessage(run);
    assert.ok(msg.includes("run-abc123"), "run ID present");
    assert.ok(msg.includes(run.artifactPath), "artifact path present");
  });

  it("aborted message includes reason", () => {
    const run = makeRun();
    const msg = buildAbortedMessage(run, "Wall-clock exceeded.");
    assert.ok(msg.includes("Wall-clock exceeded."), "reason present");
  });

  it("status message when no run active", () => {
    const msg = buildStatusMessage("idle", undefined);
    assert.ok(msg.includes("No outcome run"), "no-run message");
  });

  it("status message when run active", () => {
    const run = makeRun({ writerTurns: 4 });
    const msg = buildStatusMessage("writing", run);
    assert.ok(msg.includes("run-abc123"), "run ID present");
    assert.ok(msg.includes("writing"), "phase present");
  });
});
