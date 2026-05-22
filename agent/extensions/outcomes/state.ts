/**
 * state.ts — OutcomeState / OutcomeRun data model, persistence, and reconciliation.
 * Pure functions only; no pi API imports. Safe to unit-test without a runtime.
 */

// ── Types ──────────────────────────────────────────────────────────────────

export type Phase = "idle" | "writing" | "grading";
export type Verdict = "satisfied" | "needs_revision" | "aborted";

/** Records the entry-ID-stable boundary between phase transitions. */
export interface PhaseBoundary {
  phase: Phase;
  /** Stable entry ID from pi.appendEntry — survives tree navigation. */
  entryId: string;
  /** Wall-clock timestamp (Date.now()) at transition time. */
  timestamp: number;
}

export interface OutcomeConfig {
  /** Number of writer→grader loops before giving up. Default 3, max 20. */
  maxIterations: number;
  /** Max tool-call turns the writer may use per iteration. Default 15. */
  maxWriterTurns: number;
  /** Max tool-call turns the grader may use per iteration. Default 25. */
  maxGraderTurns: number;
  /** Wall-clock seconds per phase before abort backstop fires. Default 600. */
  maxSecondsPerPhase: number;
}

/**
 * Per-phase counters tracking how the context filter has been behaving.
 * Reset on every phase transition. Surfaced in tool result details so
 * `renderResult` can display a small filter-activity footer in TUI and
 * /export. Discussion: ~/watchers/aaa-treefix-hi.md (2026-05-19, option 4).
 */
export interface FilterStats {
  /** Number of LLM calls in the current phase where filtering actually happened. */
  callsThisPhase: number;
  /** Sum of candidate-message counts across those calls. */
  totalCandidatesThisPhase: number;
  /** Sum of kept-message counts across those calls. */
  totalKeptThisPhase: number;
  /** Snapshot of the most recent filter call, if any. */
  lastCall?: { kept: number; total: number; timestamp: number };
}

export function emptyFilterStats(): FilterStats {
  return { callsThisPhase: 0, totalCandidatesThisPhase: 0, totalKeptThisPhase: 0 };
}

export interface OutcomeRun {
  id: string;                    // uuid v4
  config: OutcomeConfig;
  iteration: number;             // 0-based
  taskDescription: string;
  /** Rubric content embedded at outcome_start time. Never surfaced to writer. */
  rubricContent: string;
  /** True if rubric was truncated to DEFAULT_MAX_BYTES on load. */
  rubricTruncated: boolean;
  /** Absolute resolved path to the artifact file. */
  artifactPath: string;
  /** Directory for findings and outcome.json. */
  outDir: string;
  /** Append-only; one entry per phase transition. */
  boundaries: PhaseBoundary[];
  /** Date.now() recorded on each phase transition; used by wall-clock backstop. */
  phaseStartedAt: number;
  /** Tool-call turn counters per phase; reset on each transition. */
  writerTurns: number;
  graderTurns: number;
  /** Paths to grader findings files, in order (findings_0.md, findings_1.md, ...). */
  findingsPaths: string[];
  verdict?: Verdict;
  /** The grader's failure feedback for the next writer turn. */
  lastFeedback?: string;
  /** Number of consecutive parse-failures from outcome_grader_complete. Abort at 3. */
  graderRetries: number;
  /** Filter activity counters; reset on each phase transition. */
  filterStats: FilterStats;
}

export interface OutcomeState {
  schemaVersion: 1;
  phase: Phase;
  run?: OutcomeRun;
}

// ── Constants ─────────────────────────────────────────────────────────────

export const OUTCOME_STATE_ENTRY = "outcomes:state";

export const DEFAULT_CONFIG: OutcomeConfig = {
  maxIterations: 3,
  maxWriterTurns: 15,
  maxGraderTurns: 25,
  maxSecondsPerPhase: 600,
};

export const MAX_ITERATIONS_HARD_CAP = 20;

// ── Factory ────────────────────────────────────────────────────────────────

export function defaultOutcomeState(): OutcomeState {
  return { schemaVersion: 1, phase: "idle" };
}

export function mergeConfig(overrides?: Partial<OutcomeConfig>): OutcomeConfig {
  return {
    ...DEFAULT_CONFIG,
    ...overrides,
    maxIterations: Math.min(
      overrides?.maxIterations ?? DEFAULT_CONFIG.maxIterations,
      MAX_ITERATIONS_HARD_CAP
    ),
  };
}

// ── Persistence ────────────────────────────────────────────────────────────

/** Parse a raw appendEntry data blob into OutcomeState. Unknown/bad shapes → default. */
export function parseStoredState(data: unknown): OutcomeState {
  if (!data || typeof data !== "object") return defaultOutcomeState();
  const d = data as Record<string, unknown>;
  if (d.schemaVersion !== 1) return defaultOutcomeState();
  const phase = isValidPhase(d.phase) ? d.phase : "idle";
  const run = parseStoredRun(d.run);
  return { schemaVersion: 1, phase, run: run ?? undefined };
}

function isValidPhase(v: unknown): v is Phase {
  return v === "idle" || v === "writing" || v === "grading";
}

function parseStoredRun(raw: unknown): OutcomeRun | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  if (typeof r.id !== "string") return null;
  return {
    id: r.id,
    config: mergeConfig(r.config as Partial<OutcomeConfig> | undefined),
    iteration: typeof r.iteration === "number" ? r.iteration : 0,
    taskDescription: String(r.taskDescription ?? ""),
    rubricContent: String(r.rubricContent ?? ""),
    rubricTruncated: Boolean(r.rubricTruncated),
    artifactPath: String(r.artifactPath ?? ""),
    outDir: String(r.outDir ?? ""),
    boundaries: Array.isArray(r.boundaries)
      ? (r.boundaries as PhaseBoundary[]).filter(isValidBoundary)
      : [],
    phaseStartedAt: typeof r.phaseStartedAt === "number" ? r.phaseStartedAt : Date.now(),
    writerTurns: typeof r.writerTurns === "number" ? r.writerTurns : 0,
    graderTurns: typeof r.graderTurns === "number" ? r.graderTurns : 0,
    findingsPaths: Array.isArray(r.findingsPaths)
      ? (r.findingsPaths as string[]).filter((p) => typeof p === "string")
      : [],
    verdict: isValidVerdict(r.verdict) ? r.verdict : undefined,
    lastFeedback: typeof r.lastFeedback === "string" ? r.lastFeedback : undefined,
    graderRetries: typeof r.graderRetries === "number" ? r.graderRetries : 0,
    filterStats: parseFilterStats(r.filterStats),
  };
}

function parseFilterStats(raw: unknown): FilterStats {
  if (!raw || typeof raw !== "object") return emptyFilterStats();
  const r = raw as Record<string, unknown>;
  const last = r.lastCall && typeof r.lastCall === "object" ? (r.lastCall as Record<string, unknown>) : undefined;
  return {
    callsThisPhase: typeof r.callsThisPhase === "number" ? r.callsThisPhase : 0,
    totalCandidatesThisPhase:
      typeof r.totalCandidatesThisPhase === "number" ? r.totalCandidatesThisPhase : 0,
    totalKeptThisPhase: typeof r.totalKeptThisPhase === "number" ? r.totalKeptThisPhase : 0,
    lastCall: last
      ? {
          kept: typeof last.kept === "number" ? last.kept : 0,
          total: typeof last.total === "number" ? last.total : 0,
          timestamp: typeof last.timestamp === "number" ? last.timestamp : 0,
        }
      : undefined,
  };
}

function isValidBoundary(v: unknown): v is PhaseBoundary {
  if (!v || typeof v !== "object") return false;
  const b = v as Record<string, unknown>;
  return (
    isValidPhase(b.phase) &&
    typeof b.entryId === "string" &&
    typeof b.timestamp === "number"
  );
}

function isValidVerdict(v: unknown): v is Verdict {
  return v === "satisfied" || v === "needs_revision" || v === "aborted";
}

// ── Reconciliation ─────────────────────────────────────────────────────────

/**
 * Check whether all boundary entry IDs exist in the provided set of known entry IDs.
 * If any are missing (session tree navigation has left them behind), reset to idle.
 *
 * Returns: { state, changed } — if changed=false, original state object is returned by
 * reference (no allocation) so callers can skip a redundant save.
 */
export function reconcileWithSession(
  state: OutcomeState,
  knownEntryIds: Set<string>
): { state: OutcomeState; changed: boolean } {
  if (!state.run || state.run.boundaries.length === 0) {
    return { state, changed: false };
  }

  const missingBoundary = state.run.boundaries.find(
    (b) => !knownEntryIds.has(b.entryId)
  );

  if (!missingBoundary) {
    return { state, changed: false }; // all boundaries valid, nothing to do
  }

  // Stale boundaries detected: reset to idle.
  return {
    state: defaultOutcomeState(),
    changed: true,
  };
}

// ── Phase transitions ──────────────────────────────────────────────────────

/**
 * Record a phase transition and update per-phase turn counters.
 * Returns a new state (never mutates).
 */
export function transitionPhase(
  state: OutcomeState,
  newPhase: Phase,
  boundaryEntryId: string
): OutcomeState {
  if (!state.run) return state; // no active run
  const now = Date.now();
  const newBoundary: PhaseBoundary = {
    phase: newPhase,
    entryId: boundaryEntryId,
    timestamp: now,
  };
  return {
    ...state,
    phase: newPhase,
    run: {
      ...state.run,
      boundaries: [...state.run.boundaries, newBoundary],
      phaseStartedAt: now,
      writerTurns: 0,
      graderTurns: 0,
      filterStats: emptyFilterStats(),
    },
  };
}

/** Increment the turn counter for the current phase. Returns new state. */
export function incrementTurns(state: OutcomeState): OutcomeState {
  if (!state.run) return state;
  if (state.phase === "writing") {
    return { ...state, run: { ...state.run, writerTurns: state.run.writerTurns + 1 } };
  }
  if (state.phase === "grading") {
    return { ...state, run: { ...state.run, graderTurns: state.run.graderTurns + 1 } };
  }
  return state;
}

/** True if current phase has exceeded its configured turn limit. */
export function isTurnLimitExceeded(state: OutcomeState): boolean {
  if (!state.run) return false;
  if (state.phase === "writing") return state.run.writerTurns > state.run.config.maxWriterTurns;
  if (state.phase === "grading") return state.run.graderTurns > state.run.config.maxGraderTurns;
  return false;
}

/** True if current phase has exceeded the wall-clock limit. */
export function isWallClockExceeded(state: OutcomeState): boolean {
  if (!state.run || state.phase === "idle") return false;
  const elapsed = Date.now() - state.run.phaseStartedAt;
  return elapsed > state.run.config.maxSecondsPerPhase * 1000;
}
