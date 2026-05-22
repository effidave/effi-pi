/**
 * pi-outcomes — Extension Entrypoint
 *
 * Replicates Anthropic CMA's Outcomes feature (rubric-based self-verification loop)
 * within a single pi session. Context filtering provides grader independence.
 *
 * Five tools:
 *   outcome_start           — begin an outcome run
 *   outcome_writer_complete — writer signals artifact is ready; triggers grader
 *   outcome_grader_complete — grader signals findings are written; drives pass/fail/retry
 *   outcome_abort           — cancel an active run
 *   outcome_status          — read-only status check
 *
 * One slash command: /outcome (alias for outcome_status in interactive mode).
 *
 * Docs references (extensions.md):
 *   registerTool           — §Custom Tools
 *   registerCommand        — §ExtensionAPI Methods
 *   pi.on("session_start") — §Session Events
 *   pi.on("context")       — §Agent Events
 *   pi.on("tool_call")     — §Tool Events
 *   pi.on("tool_result")   — §Tool Events
 *   pi.appendEntry         — §State Management
 *   ctx.ui.setStatus       — §Custom UI
 *   StringEnum             — §Custom Tools (Google-compatible enums)
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { randomUUID } from "node:crypto";
import {
  DEFAULT_MAX_BYTES,
  formatSize,
} from "@earendil-works/pi-coding-agent";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Type } from "typebox";

import { parseFindings, type FindingsFrontmatter, writeFindings } from "./findings.ts";
import {
  buildAbortedMessage,
  buildGraderBriefing,
  buildMaxIterationsMessage,
  buildRetryBriefing,
  buildSatisfiedMessage,
  buildStatusMessage,
  buildWriterBriefing,
} from "./prompts.ts";
import {
  OUTCOME_STATE_ENTRY,
  defaultOutcomeState,
  emptyFilterStats,
  incrementTurns,
  isWallClockExceeded,
  isTurnLimitExceeded,
  mergeConfig,
  parseStoredState,
  reconcileWithSession,
  transitionPhase,
  type FilterStats,
  type OutcomeConfig,
  type OutcomeRun,
  type OutcomeState,
  type Phase,
  type Verdict,
} from "./state.ts";
import { filterMessages } from "./filter.ts";
import { Text } from "@earendil-works/pi-tui";

// ── Extension ─────────────────────────────────────────────────────────────

export default function (pi: ExtensionAPI) {
  // In-memory state; persisted via appendEntry on every mutation.
  let state: OutcomeState = defaultOutcomeState();

  // ── Helpers ──────────────────────────────────────────────────────────

  function saveState(): void {
    // §State Management: store state in appendEntry for session persistence.
    pi.appendEntry(OUTCOME_STATE_ENTRY, { ...state });
  }

  function updateStatusChip(ctx: ExtensionContext): void {
    // §Custom UI → setStatus
    if (state.phase === "idle" || !state.run) {
      ctx.ui.setStatus("outcome", undefined);
      return;
    }
    const shortId = state.run.id.slice(0, 8);
    const label = `outcome:#${shortId} ${state.phase} ${state.run.iteration + 1}/${state.run.config.maxIterations}`;
    ctx.ui.setStatus("outcome", ctx.ui.theme.fg("accent", label));
  }

  /** Resolve and normalise a path param (strip @, resolve relative to ctx.cwd). */
  function normalisePath(raw: string, cwd: string): string {
    let p = raw.replace(/^@/, "").trim();
    if (!isAbsolute(p)) p = resolve(cwd, p);
    return p;
  }

  /** Load rubric content from disk; truncate if too large. */
  function loadRubric(rubricPath: string): { content: string; truncated: boolean } {
    if (!existsSync(rubricPath)) {
      throw new Error(`Rubric file not found: ${rubricPath}`);
    }
    const raw = readFileSync(rubricPath, "utf-8");
    const bytes = Buffer.byteLength(raw, "utf-8");
    if (bytes > DEFAULT_MAX_BYTES) {
      const truncated = raw.slice(0, DEFAULT_MAX_BYTES);
      return { content: truncated, truncated: true };
    }
    return { content: raw, truncated: false };
  }

  /** Write the final outcome.json on completion. */
  function writeOutcomeJson(run: OutcomeRun, verdict: Verdict): void {
    mkdirSync(run.outDir, { recursive: true });
    const data = {
      verdict,
      iterations: run.iteration + 1,
      run,
      completedAt: new Date().toISOString(),
    };
    writeFileSync(join(run.outDir, "outcome.json"), JSON.stringify(data, null, 2), "utf-8");
  }

  /** Abort the current run, write outcome.json, reset state, update UI. */
  function abortRun(reason: string, ctx: ExtensionContext): string {
    if (!state.run) return "No active outcome run.";
    const run = state.run;
    writeOutcomeJson(run, "aborted");
    const msg = buildAbortedMessage(run, reason);
    state = defaultOutcomeState();
    saveState();
    updateStatusChip(ctx);
    return msg;
  }

  // ── session_start ────────────────────────────────────────────────────
  // §Session Events → session_start

  pi.on("session_start", async (_event, ctx) => {
    // Load persisted state.
    const entries = ctx.sessionManager.getBranch();
    for (let i = entries.length - 1; i >= 0; i--) {
      const e = entries[i] as Record<string, unknown>;
      if (e?.type === "custom" && e?.customType === OUTCOME_STATE_ENTRY) {
        state = parseStoredState(e.data);
        break;
      }
    }

    // Reconcile boundary entry IDs against the current branch (S4).
    // If any boundary is stale, reset to idle and notify.
    if (state.run && state.run.boundaries.length > 0) {
      const knownIds = new Set<string>(
        entries
          .map((e: Record<string, unknown>) => e?.id as string | undefined)
          .filter((id): id is string => typeof id === "string")
      );
      const { state: reconciled, changed } = reconcileWithSession(state, knownIds);
      if (changed) {
        state = reconciled;
        saveState();
        if (ctx.hasUI) {
          ctx.ui.notify(
            "[outcomes] Stale phase boundaries detected after session navigation. Outcome state reset to idle.",
            "warning"
          );
        }
      }
    }

    updateStatusChip(ctx);
  });

  // ── before_agent_start ──────────────────────────────────────────────
  // §Agent Events → before_agent_start
  // Inject a static meta-instruction when an outcome is active.

  pi.on("before_agent_start", async (event) => {
    if (state.phase === "idle" || !state.run) return;
    const meta =
      "\n\nOUTCOME LOOP ACTIVE — follow these rules:\n" +
      "- When you receive a tool result from outcome_start, outcome_writer_complete, or outcome_grader_complete:\n" +
      "  treat that result as your next instruction. Follow it precisely.\n" +
      "- Writer phases: write the artifact to the specified path. Do NOT read the rubric.\n" +
      "- Grader phases: read artifact + rubric from the briefing, write findings, grade independently.\n" +
      "- Never call outcome tools from the wrong phase (writer calls outcome_writer_complete only;\n" +
      "  grader calls outcome_grader_complete only).";
    return { systemPrompt: event.systemPrompt + meta };
  });

  // ── context event ────────────────────────────────────────────────────
  // §Agent Events → context
  // Apply phase-based message filter for grader independence.

  pi.on("context", async (event, ctx) => {
    if (state.phase === "idle" || !state.run) return;

    // Build entryId → message index map.
    const branch = ctx.sessionManager.getBranch();
    const entryIdToIndex = new Map<string, number>();
    for (let i = 0; i < event.messages.length && i < branch.length; i++) {
      const e = branch[i] as Record<string, unknown>;
      const id = e?.id as string | undefined;
      if (id) entryIdToIndex.set(id, i);
    }

    const filtered = filterMessages({
      messages: event.messages as Record<string, unknown>[],
      phase: state.phase,
      boundaries: state.run.boundaries,
      entryIdToIndex,
    });

    if (filtered !== event.messages) {
      // Emit observability snapshot so external tooling (pi-log-analyst, audits)
      // can answer "what did the model see on this call?" without re-running the
      // filter. Pattern: per-extension self-report (mirrors wp-congo-state).
      // Only emit when filtering actually happened (cost-mitigation: idle and
      // no-op calls produce no entry). Discussion: ~/watchers/aaa-treefix-hi.md
      // (2026-05-19, "how could we add something observable to the session logs").
      const msgToIdx = new Map<unknown, number>();
      for (let i = 0; i < event.messages.length; i++) msgToIdx.set(event.messages[i], i);
      const surviving = new Set<number>();
      for (const m of filtered) {
        const idx = msgToIdx.get(m);
        if (idx !== undefined) surviving.add(idx);
      }
      const includedEntryIds: string[] = [];
      for (const [entryId, idx] of entryIdToIndex) {
        if (surviving.has(idx)) includedEntryIds.push(entryId);
      }
      pi.appendEntry("outcomes:context-snapshot", {
        phase: state.phase,
        iteration: state.run.iteration,
        includedEntryIds,
      });

      // Update FilterStats so renderResult on outcome_* tool returns can
      // show a small filter-activity footer. State is persisted on phase
      // transitions, so we don't saveState() here (would be too frequent).
      const fs = state.run.filterStats;
      const updatedRun: OutcomeRun = {
        ...state.run,
        filterStats: {
          callsThisPhase: fs.callsThisPhase + 1,
          totalCandidatesThisPhase: fs.totalCandidatesThisPhase + event.messages.length,
          totalKeptThisPhase: fs.totalKeptThisPhase + filtered.length,
          lastCall: {
            kept: filtered.length,
            total: event.messages.length,
            timestamp: Date.now(),
          },
        },
      };
      state = { ...state, run: updatedRun };

      return { messages: filtered };
    }
  });

  // ── tool_call event ──────────────────────────────────────────────────
  // §Tool Events → tool_call
  // Increment per-phase turn counter on every tool invocation.

  pi.on("tool_call", async (_event, _ctx) => {
    if (state.phase === "idle" || !state.run) return;
    state = incrementTurns(state);
    // (Don't save on every tool_call — too frequent; save on phase transitions instead.)
  });

  // ── tool_result event ────────────────────────────────────────────────
  // §Tool Events → tool_result
  // Apply wall-clock and turn-limit backstops on every tool result.
  // Handle outcome_writer_complete and outcome_grader_complete transitions.

  pi.on("tool_result", async (event, ctx) => {
    if (state.phase === "idle" || !state.run) return;

    // Wall-clock backstop (S3).
    if (isWallClockExceeded(state)) {
      const msg = abortRun(
        `Phase ${state.phase} exceeded ${state.run.config.maxSecondsPerPhase}s wall-clock limit.`,
        ctx
      );
      ctx.ui.notify(`[outcomes] ${msg}`, "warning");
      return;
    }

    // Turn-limit backstop.
    if (isTurnLimitExceeded(state)) {
      const maxTurns =
        state.phase === "writing"
          ? state.run.config.maxWriterTurns
          : state.run.config.maxGraderTurns;
      const msg = abortRun(
        `Phase ${state.phase} exceeded ${maxTurns}-turn limit.`,
        ctx
      );
      ctx.ui.notify(`[outcomes] ${msg}`, "warning");
      return;
    }

    // Handle outcome tool results — note: the tools themselves return the
    // new content; the tool_result event fires *after* the tool has returned.
    // We use the toolName to detect phase transitions.
    const toolName = (event as Record<string, unknown>).toolName as string | undefined;

    if (toolName === "outcome_writer_complete" || toolName === "outcome_grader_complete") {
      // Phase transition already applied by the tool's execute function.
      // Save state and update UI here (tool_result is the right place to flush).
      saveState();
      updateStatusChip(ctx);
    }
  });

  // ── Tools ─────────────────────────────────────────────────────────────

  /**
   * Shared `renderResult` for the user-facing outcome_* tools. Renders the
   * tool's content text PLUS a small filter-activity footer derived from
   * `details.filterStats`. Used by both the TUI and the HTML exporter
   * (`dist/core/export-html/tool-renderer.js` calls each tool's renderResult
   * to produce HTML output for /export).
   *
   * Reading filterStats from `details` (rather than current closure state)
   * keeps the footer historically accurate: when /export is run later, each
   * tool result still shows the filter state captured at the time of that
   * tool call.
   *
   * Discussion: ~/watchers/aaa-treefix-hi.md (2026-05-19, "option 4").
   */
  function renderOutcomeToolResult(
    result: { content?: Array<{ type: string; text?: string }>; details?: unknown },
    theme: { fg: (slot: string, text: string) => string },
  ): Text {
    const text = result.content?.[0]?.text ?? "";
    const details = (result.details ?? {}) as { filterStats?: FilterStats; phase?: string };
    const fs = details.filterStats;
    if (!fs || fs.callsThisPhase === 0) {
      return new Text(text, 0, 0);
    }
    const phaseLabel = details.phase ? ` (${details.phase})` : "";
    const last = fs.lastCall;
    const summary =
      `${fs.callsThisPhase} call${fs.callsThisPhase === 1 ? "" : "s"} filtered` +
      (last ? ` · last kept ${last.kept}/${last.total} entries` : "") +
      ` · aggregate kept ${fs.totalKeptThisPhase}/${fs.totalCandidatesThisPhase}`;
    const footer =
      "\n\n" +
      theme.fg("dim", `── Context filter${phaseLabel} ──`) +
      "\n" +
      theme.fg("muted", summary);
    return new Text(text + footer, 0, 0);
  }

  // § outcome_start ─────────────────────────────────────────────────────

  pi.registerTool({
    name: "outcome_start",
    label: "Start Outcome",
    description:
      "Begin an outcome run. The agent alternates between writer and grader roles, " +
      "looping until the rubric passes or the maximum iterations are reached.",
    promptSnippet: "Start a rubric-based self-verification loop (writer + grader)",
    promptGuidelines: [
      "Use outcome_start when the user asks for an artifact that should be verified against " +
        "a rubric. Write the rubric to a file first, then call outcome_start.",
    ],
    parameters: Type.Object({
      taskDescription: Type.String({
        description: "What the writer should produce. The grader never sees this.",
      }),
      rubricPath: Type.String({
        description:
          "Absolute path to the rubric markdown file. The extension reads and embeds it; " +
          "the writer never learns this path.",
      }),
      artifactPath: Type.String({
        description: "Absolute path where the writer must save the artifact.",
      }),
      config: Type.Optional(
        Type.Object({
          maxIterations: Type.Optional(
            Type.Number({ description: "Max writer/grader iterations. Default 3, max 20." })
          ),
          maxWriterTurns: Type.Optional(
            Type.Number({ description: "Max LLM turns the writer may use per iteration. Default 15." })
          ),
          maxGraderTurns: Type.Optional(
            Type.Number({ description: "Max LLM turns the grader may use per iteration. Default 25." })
          ),
          maxSecondsPerPhase: Type.Optional(
            Type.Number({ description: "Wall-clock seconds per phase before abort backstop. Default 600." })
          ),
        })
      ),
    }),

    async execute(toolCallId, params, signal, _onUpdate, ctx) {
      if (signal?.aborted) throw new Error("Cancelled");

      // P5: reject if run already active.
      if (state.phase !== "idle" && state.run) {
        throw new Error(
          `Outcome already active (run: ${state.run.id}, phase: ${state.phase}, ` +
            `iteration: ${state.run.iteration + 1}/${state.run.config.maxIterations}). ` +
            `Call outcome_abort to cancel it first.`
        );
      }

      const rubricPath = normalisePath(params.rubricPath, ctx.cwd);
      const artifactPath = normalisePath(params.artifactPath, ctx.cwd);
      const config = mergeConfig(params.config);

      // P2: load and embed rubric content.
      const { content: rubricContent, truncated: rubricTruncated } = loadRubric(rubricPath);
      if (rubricTruncated) {
        ctx.ui.notify(
          `[outcomes] Rubric at ${rubricPath} was truncated from >${formatSize(DEFAULT_MAX_BYTES)} to fit context.`,
          "warning"
        );
      }

      const id = randomUUID();
      const outDir = join(ctx.cwd, "outcomes", id);
      mkdirSync(outDir, { recursive: true });

      const run: OutcomeRun = {
        id,
        config,
        iteration: 0,
        taskDescription: params.taskDescription,
        rubricContent,
        rubricTruncated,
        artifactPath,
        outDir,
        boundaries: [],
        phaseStartedAt: Date.now(),
        writerTurns: 0,
        graderTurns: 0,
        findingsPaths: [],
        graderRetries: 0,
        filterStats: emptyFilterStats(),
      };

      // Transition to writing phase. The boundary entry ID is the tool call itself;
      // F4 fix: use the real toolCallId (pi session entry ID) as the boundary entryId.
      // This allows reconcileWithSession on session_start to match boundaries against
      // actual session branch entries, enabling correct persistence across restarts.
      state = { schemaVersion: 1, phase: "writing", run };
      state = transitionPhase(state, "writing", toolCallId);
      saveState();
      updateStatusChip(ctx);

      const briefing = buildWriterBriefing(run);
      return {
        content: [{ type: "text", text: briefing }],
        details: {
          runId: id,
          phase: "writing",
          filterStats: run.filterStats,
        },
      };
    },
    renderResult: (result, _opts, theme) => renderOutcomeToolResult(result as any, theme),
  });

  // § outcome_writer_complete ───────────────────────────────────────────

  pi.registerTool({
    name: "outcome_writer_complete",
    label: "Writer Complete",
    description:
      "Signal that the writer has finished the artifact. The extension transitions to the grader phase.",
    parameters: Type.Object({
      artifactPath: Type.String({
        description: "The path the artifact was written to (must match outcome_start artifactPath).",
      }),
    }),

    async execute(toolCallId, params, signal, _onUpdate, ctx) {
      if (signal?.aborted) throw new Error("Cancelled");

      if (state.phase !== "writing" || !state.run) {
        throw new Error(
          "outcome_writer_complete called outside writing phase. " +
            `Current phase: ${state.phase}.`
        );
      }

      const artifactPath = normalisePath(params.artifactPath, ctx.cwd);

      // S1: Validate artifact file.
      if (!existsSync(artifactPath)) {
        throw new Error(`Artifact file not found: ${artifactPath}. Write it first, then call this tool.`);
      }

      const stat = await import("node:fs/promises").then((m) => m.stat(artifactPath));
      if (stat.size === 0) {
        throw new Error(`Artifact file is empty: ${artifactPath}`);
      }

      if (stat.mtimeMs < state.run.phaseStartedAt) {
        throw new Error(
          `Artifact file at ${artifactPath} has not been modified since the writer phase started. ` +
            `Write the artifact, then call this tool.`
        );
      }

      // Snapshot filter stats from the writing phase BEFORE we transitionPhase
      // (which resets them). Surfaced via renderResult so /export shows what
      // the filter did during the just-completed writing phase.
      const writingFilterStats = state.run.filterStats;

      // Transition to grading phase.
      const iteration = state.run.iteration;
      const findingsPath = join(state.run.outDir, `findings_${iteration}.md`);
      const updatedRun: OutcomeRun = {
        ...state.run,
        findingsPaths: [...state.run.findingsPaths, findingsPath],
      };
      state = { ...state, run: updatedRun };
      // F4 fix: use real toolCallId as boundary entryId for session persistence.
      state = transitionPhase(state, "grading", toolCallId);
      // (State saved in tool_result event handler after tool completes.)

      const briefing = buildGraderBriefing(updatedRun, findingsPath);
      return {
        content: [{ type: "text", text: briefing }],
        details: {
          runId: updatedRun.id,
          phase: "writing (just ended)",
          iteration,
          findingsPath,
          filterStats: writingFilterStats,
        },
      };
    },
    renderResult: (result, _opts, theme) => renderOutcomeToolResult(result as any, theme),
  });

  // § outcome_grader_complete ──────────────────────────────────────────

  pi.registerTool({
    name: "outcome_grader_complete",
    label: "Grader Complete",
    description:
      "Signal that the grader has finished. The extension reads the findings file, " +
      "determines verdict, and either completes the outcome or starts the next writer iteration.",
    parameters: Type.Object({
      findingsPath: Type.String({ description: "Path to the findings file the grader wrote." }),
      verdict: StringEnum(["satisfied", "needs_revision"] as const, {
        description: "The grader's verdict.",
      }),
      summary: Type.String({ description: "One-line scoreboard (e.g. 'Coverage 6/7. Citations 5/6 verified.')." }),
      feedback: Type.Optional(
        Type.String({
          description:
            "Bulleted failures list. Required when verdict is needs_revision. " +
            "Omit if satisfied.",
        })
      ),
    }),

    async execute(toolCallId, params, signal, _onUpdate, ctx) {
      if (signal?.aborted) throw new Error("Cancelled");

      if (state.phase !== "grading" || !state.run) {
        throw new Error(
          `outcome_grader_complete called outside grading phase. Current phase: ${state.phase}.`
        );
      }

      const findingsPath = normalisePath(params.findingsPath, ctx.cwd);

      // P3: Mandatory findings file parsing.
      let parsed: { frontmatter: FindingsFrontmatter };
      try {
        parsed = parseFindings(findingsPath);
      } catch (err) {
        const retries = state.run.graderRetries + 1;
        if (retries >= 3) {
          const msg = abortRun(
            `Findings file parse failed 3 times. Last error: ${err instanceof Error ? err.message : String(err)}`,
            ctx
          );
          return { content: [{ type: "text", text: msg }], details: { aborted: true } };
        }
        state = { ...state, run: { ...state.run, graderRetries: retries } };
        saveState();
        throw new Error(
          `Findings file could not be parsed (attempt ${retries}/3): ${err instanceof Error ? err.message : String(err)}. ` +
            `Rewrite the findings file with the required YAML frontmatter and call outcome_grader_complete again.`
        );
      }

      const verdictFromFile = parsed.frontmatter.verdict;
      const iteration = state.run.iteration;
      const run = state.run;
      // Capture grading-phase filter stats BEFORE any phase reset or run-end,
      // so they're available for details/renderResult below.
      const gradingFilterStats = run.filterStats;

      if (verdictFromFile === "satisfied") {
        // Outcome complete.
        writeOutcomeJson(run, "satisfied");
        state = defaultOutcomeState();
        saveState();
        updateStatusChip(ctx);
        const msg = buildSatisfiedMessage(run);
        return {
          content: [{ type: "text", text: msg }],
          details: { verdict: "satisfied", iteration, phase: "grading (just ended)", filterStats: gradingFilterStats },
        };
      }

      // needs_revision
      const nextIteration = iteration + 1;
      if (nextIteration >= run.config.maxIterations) {
        // Max iterations reached.
        writeOutcomeJson(run, "aborted");
        state = defaultOutcomeState();
        saveState();
        updateStatusChip(ctx);
        const msg = buildMaxIterationsMessage(run);
        return {
          content: [{ type: "text", text: msg }],
          details: { verdict: "aborted", iteration, phase: "grading (just ended)", filterStats: gradingFilterStats },
        };
      }

      // Start next writer iteration.
      const updatedRun: OutcomeRun = {
        ...run,
        iteration: nextIteration,
        lastFeedback: params.feedback ?? params.summary,
        graderRetries: 0,
      };
      state = { ...state, run: updatedRun };
      // F4 fix: use real toolCallId as boundary entryId for session persistence.
      state = transitionPhase(state, "writing", toolCallId);
      // (State saved in tool_result event handler.)

      const retryBriefing = buildRetryBriefing(updatedRun);
      return {
        content: [{ type: "text", text: retryBriefing }],
        details: {
          verdict: "needs_revision",
          iteration,
          nextIteration,
          phase: "grading (just ended)",
          filterStats: gradingFilterStats,
        },
      };
    },
    renderResult: (result, _opts, theme) => renderOutcomeToolResult(result as any, theme),
  });

  // § outcome_abort ────────────────────────────────────────────────────

  pi.registerTool({
    name: "outcome_abort",
    label: "Abort Outcome",
    description: "Cancel an active outcome run cleanly. Writes a final outcome.json with verdict aborted.",
    parameters: Type.Object({
      reason: Type.Optional(Type.String({ description: "Why the run is being aborted." })),
    }),

    async execute(_id, params, signal, _onUpdate, ctx) {
      if (signal?.aborted) throw new Error("Cancelled");
      // Capture stats from the active run BEFORE abortRun resets state.
      const priorStats = state.run?.filterStats;
      const priorPhase = state.phase;
      const msg = abortRun(params.reason ?? "User requested abort.", ctx);
      return {
        content: [{ type: "text", text: msg }],
        details: { verdict: "aborted", phase: priorPhase, filterStats: priorStats },
      };
    },
    renderResult: (result, _opts, theme) => renderOutcomeToolResult(result as any, theme),
  });

  // § outcome_status ───────────────────────────────────────────────────

  pi.registerTool({
    name: "outcome_status",
    label: "Outcome Status",
    description: "Read-only status check for the active outcome run.",
    parameters: Type.Object({}),

    async execute(_id, _params, signal, _onUpdate, _ctx) {
      if (signal?.aborted) throw new Error("Cancelled");
      const msg = buildStatusMessage(state.phase, state.run);
      return {
        content: [{ type: "text", text: msg }],
        details: {
          phase: state.phase,
          run: state.run
            ? {
                id: state.run.id,
                iteration: state.run.iteration,
                maxIterations: state.run.config.maxIterations,
                writerTurns: state.run.writerTurns,
                graderTurns: state.run.graderTurns,
                phaseElapsedMs: Date.now() - state.run.phaseStartedAt,
              }
            : null,
          filterStats: state.run?.filterStats,
        },
      };
    },
    renderResult: (result, _opts, theme) => renderOutcomeToolResult(result as any, theme),
  });

  // ── Slash command ────────────────────────────────────────────────────
  // §ExtensionAPI Methods → registerCommand

  pi.registerCommand("outcome", {
    description: "Show the status of the active outcome run (if any).",
    handler: async (_args: string, ctx: ExtensionCommandContext) => {
      const msg = buildStatusMessage(state.phase, state.run);
      ctx.ui.notify(msg, "info");
    },
  });
}
