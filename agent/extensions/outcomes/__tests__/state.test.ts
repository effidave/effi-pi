/**
 * state.test.ts — Tests for OutcomeState persistence and phase transitions.
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";
import {
  defaultOutcomeState,
  incrementTurns,
  isWallClockExceeded,
  isTurnLimitExceeded,
  mergeConfig,
  parseStoredState,
  reconcileWithSession,
  transitionPhase,
  type OutcomeRun,
  type OutcomeState,
  MAX_ITERATIONS_HARD_CAP,
  DEFAULT_CONFIG,
} from "../state.ts";

// ── Helpers ────────────────────────────────────────────────────────────────

function makeRun(overrides: Partial<OutcomeRun> = {}): OutcomeRun {
  return {
    id: "test-run-id",
    config: mergeConfig(),
    iteration: 0,
    taskDescription: "Write a brief.",
    rubricContent: "# Rubric\n\n1. Coverage.",
    rubricTruncated: false,
    artifactPath: "/tmp/artifact.md",
    outDir: "/tmp/outcomes/test-run-id",
    boundaries: [],
    phaseStartedAt: Date.now(),
    writerTurns: 0,
    graderTurns: 0,
    findingsPaths: [],
    graderRetries: 0,
    ...overrides,
  };
}

function makeState(overrides: Partial<OutcomeState> = {}): OutcomeState {
  return { ...defaultOutcomeState(), ...overrides };
}

// ── mergeConfig ────────────────────────────────────────────────────────────

describe("mergeConfig", () => {
  it("returns defaults when no overrides given", () => {
    const c = mergeConfig();
    assert.equal(c.maxIterations, DEFAULT_CONFIG.maxIterations);
    assert.equal(c.maxWriterTurns, DEFAULT_CONFIG.maxWriterTurns);
    assert.equal(c.maxGraderTurns, DEFAULT_CONFIG.maxGraderTurns);
  });

  it("applies partial overrides", () => {
    const c = mergeConfig({ maxIterations: 5 });
    assert.equal(c.maxIterations, 5);
    assert.equal(c.maxWriterTurns, DEFAULT_CONFIG.maxWriterTurns);
  });

  it("clamps maxIterations to hard cap", () => {
    const c = mergeConfig({ maxIterations: 999 });
    assert.equal(c.maxIterations, MAX_ITERATIONS_HARD_CAP);
  });
});

// ── parseStoredState ───────────────────────────────────────────────────────

describe("parseStoredState", () => {
  it("returns default state for null input", () => {
    const s = parseStoredState(null);
    assert.equal(s.phase, "idle");
    assert.equal(s.run, undefined);
  });

  it("returns default state for wrong schemaVersion", () => {
    const s = parseStoredState({ schemaVersion: 2 });
    assert.equal(s.phase, "idle");
  });

  it("round-trips a valid state", () => {
    const run = makeRun({
      boundaries: [{ phase: "writing", entryId: "abc", timestamp: 1000 }],
    });
    const original: OutcomeState = { schemaVersion: 1, phase: "writing", run };
    const restored = parseStoredState(JSON.parse(JSON.stringify(original)));
    assert.equal(restored.schemaVersion, 1);
    assert.equal(restored.phase, "writing");
    assert.equal(restored.run?.id, "test-run-id");
    assert.equal(restored.run?.boundaries.length, 1);
    assert.equal(restored.run?.boundaries[0]?.entryId, "abc");
  });

  it("falls back to defaults for missing run fields", () => {
    const raw = { schemaVersion: 1, phase: "writing", run: { id: "x" } };
    const s = parseStoredState(raw);
    assert.equal(s.run?.id, "x");
    assert.equal(s.run?.iteration, 0);
    assert.deepEqual(s.run?.boundaries, []);
    assert.deepEqual(s.run?.findingsPaths, []);
  });
});

// ── reconcileWithSession ───────────────────────────────────────────────────

describe("reconcileWithSession", () => {
  it("returns unchanged when no run", () => {
    const s = defaultOutcomeState();
    const { state, changed } = reconcileWithSession(s, new Set());
    assert.equal(changed, false);
    assert.equal(state, s); // same reference
  });

  it("returns unchanged when no boundaries", () => {
    const s: OutcomeState = { schemaVersion: 1, phase: "writing", run: makeRun() };
    const { state, changed } = reconcileWithSession(s, new Set());
    assert.equal(changed, false);
    assert.equal(state, s);
  });

  it("returns unchanged when all boundary IDs are present", () => {
    const run = makeRun({
      boundaries: [{ phase: "writing", entryId: "aaa", timestamp: 1000 }],
    });
    const s: OutcomeState = { schemaVersion: 1, phase: "writing", run };
    const knownIds = new Set(["aaa"]);
    const { state, changed } = reconcileWithSession(s, knownIds);
    assert.equal(changed, false);
    assert.equal(state, s);
  });

  it("resets to idle when a boundary entry ID is missing (S4)", () => {
    const run = makeRun({
      boundaries: [{ phase: "writing", entryId: "missing-id", timestamp: 1000 }],
    });
    const s: OutcomeState = { schemaVersion: 1, phase: "writing", run };
    const { state, changed } = reconcileWithSession(s, new Set(["other-id"]));
    assert.equal(changed, true);
    assert.equal(state.phase, "idle");
    assert.equal(state.run, undefined);
  });
});

// ── transitionPhase ────────────────────────────────────────────────────────

describe("transitionPhase", () => {
  it("appends a boundary and resets turn counters", () => {
    const run = makeRun({ writerTurns: 5, graderTurns: 3 });
    const s: OutcomeState = { schemaVersion: 1, phase: "writing", run };
    const next = transitionPhase(s, "grading", "entry-id-1");
    assert.equal(next.phase, "grading");
    assert.equal(next.run!.boundaries.length, 1);
    assert.equal(next.run!.boundaries[0]!.phase, "grading");
    assert.equal(next.run!.boundaries[0]!.entryId, "entry-id-1");
    assert.equal(next.run!.writerTurns, 0);
    assert.equal(next.run!.graderTurns, 0);
  });

  it("does not mutate the original state", () => {
    const run = makeRun();
    const s: OutcomeState = { schemaVersion: 1, phase: "writing", run };
    transitionPhase(s, "grading", "eid");
    assert.equal(s.run!.boundaries.length, 0);
  });
});

// ── incrementTurns ────────────────────────────────────────────────────────

describe("incrementTurns", () => {
  it("increments writerTurns in writing phase", () => {
    const s: OutcomeState = { schemaVersion: 1, phase: "writing", run: makeRun() };
    const next = incrementTurns(s);
    assert.equal(next.run!.writerTurns, 1);
    assert.equal(next.run!.graderTurns, 0);
  });

  it("increments graderTurns in grading phase", () => {
    const s: OutcomeState = { schemaVersion: 1, phase: "grading", run: makeRun() };
    const next = incrementTurns(s);
    assert.equal(next.run!.graderTurns, 1);
    assert.equal(next.run!.writerTurns, 0);
  });

  it("does nothing in idle phase", () => {
    const s = defaultOutcomeState();
    const next = incrementTurns(s);
    assert.equal(next, s);
  });
});

// ── isTurnLimitExceeded / isWallClockExceeded ─────────────────────────────

describe("limit checks", () => {
  it("isTurnLimitExceeded: false when under limit", () => {
    const s: OutcomeState = {
      schemaVersion: 1,
      phase: "writing",
      run: makeRun({ writerTurns: 5, config: mergeConfig({ maxWriterTurns: 15 }) }),
    };
    assert.equal(isTurnLimitExceeded(s), false);
  });

  it("isTurnLimitExceeded: true when over limit", () => {
    const s: OutcomeState = {
      schemaVersion: 1,
      phase: "writing",
      run: makeRun({ writerTurns: 16, config: mergeConfig({ maxWriterTurns: 15 }) }),
    };
    assert.equal(isTurnLimitExceeded(s), true);
  });

  it("isWallClockExceeded: false when phase just started", () => {
    const s: OutcomeState = {
      schemaVersion: 1,
      phase: "writing",
      run: makeRun({
        phaseStartedAt: Date.now(),
        config: mergeConfig({ maxSecondsPerPhase: 600 }),
      }),
    };
    assert.equal(isWallClockExceeded(s), false);
  });

  it("isWallClockExceeded: true when phase started long ago", () => {
    const s: OutcomeState = {
      schemaVersion: 1,
      phase: "writing",
      run: makeRun({
        phaseStartedAt: Date.now() - 700_000, // 700 seconds ago
        config: mergeConfig({ maxSecondsPerPhase: 600 }),
      }),
    };
    assert.equal(isWallClockExceeded(s), true);
  });
});
