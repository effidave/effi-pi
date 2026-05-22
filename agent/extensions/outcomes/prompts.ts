/**
 * prompts.ts — Writer and grader instruction templates.
 * Pure functions; no IO, no pi API imports.
 */

import type { OutcomeRun } from "./state.ts";

// ── Writer ────────────────────────────────────────────────────────────────

/**
 * Build the writer's first briefing (returned as tool result from outcome_start).
 * Does NOT include the rubric path — the writer should never know where the rubric lives.
 */
export function buildWriterBriefing(run: OutcomeRun): string {
  return [
    `You are the WRITER for outcome ${run.id} (iteration ${run.iteration + 1}/${run.config.maxIterations}).`,
    ``,
    `Your task:`,
    run.taskDescription,
    ``,
    `Write your artifact to exactly this path:`,
    run.artifactPath,
    ``,
    `When you have finished writing the artifact, call:`,
    `  outcome_writer_complete({ artifactPath: "${run.artifactPath}" })`,
    ``,
    `Rules:`,
    `- Do NOT read any files in the outcomes/ directory.`,
    `- The grader's rubric and findings are not for you to see.`,
    `- Write to the specified path only. Do not write partial output; call the tool only when done.`,
  ].join("\n");
}

/**
 * Build the writer's retry briefing (returned as tool result from outcome_grader_complete
 * when verdict=needs_revision and iterations remain).
 */
export function buildRetryBriefing(run: OutcomeRun): string {
  return [
    `You are the WRITER again. Outcome ${run.id} — grader pass ${run.iteration}/${run.config.maxIterations} returned needs_revision.`,
    ``,
    `Grader feedback:`,
    run.lastFeedback ?? "(no feedback provided)",
    ``,
    `Read your previous artifact at:`,
    run.artifactPath,
    ``,
    `Address each issue in the feedback above. Overwrite the same file when done, then call:`,
    `  outcome_writer_complete({ artifactPath: "${run.artifactPath}" })`,
    ``,
    `Rules:`,
    `- Do NOT read any files in the outcomes/ directory.`,
    `- Fix the issues, do not add unrelated changes.`,
  ].join("\n");
}

// ── Grader ────────────────────────────────────────────────────────────────

/**
 * Build the grader's briefing (returned as tool result from outcome_writer_complete).
 * Includes the full rubric content inline — the grader never reads from disk.
 */
export function buildGraderBriefing(run: OutcomeRun, findingsPath: string): string {
  const rubricNote = run.rubricTruncated
    ? `[NOTE: Rubric was truncated to fit context. Full version on disk at the original path.]\n\n`
    : "";

  return [
    `You are the GRADER for outcome ${run.id} (pass ${run.iteration + 1}/${run.config.maxIterations}).`,
    ``,
    `The artifact to grade is at:`,
    run.artifactPath,
    ``,
    `Apply this rubric:`,
    `<<<RUBRIC`,
    rubricNote + run.rubricContent,
    `RUBRIC>>>`,
    ``,
    `Write your findings to exactly this path:`,
    findingsPath,
    ``,
    `The findings file MUST begin with YAML frontmatter in exactly this format:`,
    `---`,
    `verdict: satisfied | needs_revision`,
    `iteration: ${run.iteration}`,
    `criteria_results:`,
    `  - id: <criterion_id>`,
    `    status: satisfied | needs_revision`,
    `    feedback: "<one sentence — required only if needs_revision>"`,
    `  - id: <next_criterion_id>`,
    `    ...`,
    `---`,
    ``,
    `After the frontmatter, write a brief prose section:`,
    `  Line 1: one-line scoreboard (e.g. "Coverage N/7. Citations M/K verified.")`,
    `  Then one bullet per failure with what is wrong and what the writer should do.`,
    ``,
    `When the findings file is written, call:`,
    `  outcome_grader_complete({`,
    `    findingsPath: "${findingsPath}",`,
    `    verdict: "<satisfied or needs_revision>",`,
    `    summary: "<one-line scoreboard>",`,
    `    feedback: "<bulleted failures — omit if satisfied>"`,
    `  })`,
    ``,
    `Rules:`,
    `- Grade each criterion independently.`,
    `- Require concrete evidence before marking satisfied.`,
    `- Describe what is wrong and what to do, not how to do it.`,
    `- Do NOT write or modify the artifact file.`,
  ].join("\n");
}

// ── Completion messages ───────────────────────────────────────────────────

export function buildSatisfiedMessage(run: OutcomeRun): string {
  return [
    `Outcome ${run.id} SATISFIED after ${run.iteration + 1} iteration(s).`,
    `Final artifact: ${run.artifactPath}`,
    `Final findings: ${run.findingsPaths.at(-1) ?? "(none)"}`,
  ].join("\n");
}

export function buildMaxIterationsMessage(run: OutcomeRun): string {
  return [
    `Outcome ${run.id} ended UNSATISFIED — reached maximum iterations (${run.config.maxIterations}).`,
    `Artifact: ${run.artifactPath}`,
    `Last findings: ${run.findingsPaths.at(-1) ?? "(none)"}`,
    ``,
    `Review the last findings file for remaining issues.`,
  ].join("\n");
}

export function buildAbortedMessage(run: OutcomeRun, reason: string): string {
  return [
    `Outcome ${run.id} ABORTED at iteration ${run.iteration + 1}/${run.config.maxIterations}.`,
    `Reason: ${reason}`,
    `Last findings: ${run.findingsPaths.at(-1) ?? "(none)"}`,
  ].join("\n");
}

export function buildStatusMessage(
  phase: string,
  run: OutcomeRun | undefined
): string {
  if (!run) return "No outcome run is active.";
  const elapsed = Math.round((Date.now() - run.phaseStartedAt) / 1000);
  const turns =
    phase === "writing"
      ? `${run.writerTurns}/${run.config.maxWriterTurns} writer turns`
      : `${run.graderTurns}/${run.config.maxGraderTurns} grader turns`;
  return [
    `Outcome ${run.id}`,
    `Phase: ${phase}`,
    `Iteration: ${run.iteration + 1}/${run.config.maxIterations}`,
    `Turns this phase: ${turns}`,
    `Phase elapsed: ${elapsed}s / ${run.config.maxSecondsPerPhase}s`,
    `Artifact: ${run.artifactPath}`,
    `Out dir: ${run.outDir}`,
  ].join("\n");
}
