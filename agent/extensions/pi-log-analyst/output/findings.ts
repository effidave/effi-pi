// Findings writer -- JSON + Markdown.

import * as fsp from "node:fs/promises";
import * as path from "node:path";
import { resolve } from "node:path";
import type { AnalysisResult, HarnessRecommendation, Signal } from "../types.ts";

/**
 * Optional file writer callback for dependency injection.
 * Default: plain fsp.writeFile. index.ts passes a version wrapped
 * in withFileMutationQueue (Gate 6) without requiring pi-coding-agent
 * to be importable from this helper file.
 */
export type FileWriter = (filePath: string, content: string) => Promise<void>;

const defaultWriter: FileWriter = (p, c) => fsp.writeFile(p, c, "utf8");

export async function writeFindings(
  result: AnalysisResult,
  outputDir: string,
  format: "json" | "markdown" | "both" = "both",
  writer: FileWriter = defaultWriter
): Promise<{ jsonPath?: string; mdPath?: string }> {
  await fsp.mkdir(outputDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const base = `${result.sessionId}-${stamp}`;
  const out: { jsonPath?: string; mdPath?: string } = {};

  if (format === "json" || format === "both") {
    const p = resolve(path.join(outputDir, `${base}.json`));
    await writer(p, JSON.stringify(result, null, 2) + "\n");
    out.jsonPath = p;
  }
  if (format === "markdown" || format === "both") {
    const p = resolve(path.join(outputDir, `${base}.md`));
    await writer(p, renderMarkdown(result));
    out.mdPath = p;
  }
  return out;
}

export function renderMarkdown(result: AnalysisResult): string {
  const lines: string[] = [];
  lines.push(`# pi-log-analyst findings`);
  lines.push("");
  lines.push(`- Session: \`${result.sessionId}\``);
  lines.push(`- Source: \`${result.sessionPath}\``);
  lines.push(`- Analysed at: ${result.analysedAt}`);
  lines.push(`- Mode: ${result.mode}`);
  lines.push(
    `- Usage: input=${result.usageSummary.totalInput}, output=${result.usageSummary.totalOutput}, turns=${result.usageSummary.turnCount}, est. cost=$${result.usageSummary.estimatedCostUsd.toFixed(4)}`
  );
  if (result.modelHistory.length > 0) {
    lines.push(`- Models: ${result.modelHistory.map((m) => `${m.provider}/${m.modelId}`).join(", ")}`);
  }
  lines.push("");

  lines.push(`## Signals (${result.signals.length})`);
  if (result.signals.length === 0) {
    lines.push("");
    lines.push("_No signals detected on the active branch._");
  } else {
    lines.push("");
    lines.push("| Signal | Severity | Description | Entries |");
    lines.push("|---|---|---|---|");
    for (const s of result.signals) lines.push(renderSignalRow(s));
  }
  lines.push("");

  lines.push(`## Reasoning trace signals`);
  lines.push("");
  lines.push(
    "_Reasoning-trace heuristic signals (REASONING_*) and the recommendations they would produce are deferred to Phase 2 alongside the agent confirmer. Raw reasoning traces are still extracted (`extract_reasoning_traces` / `/log-traces`) for manual inspection._"
  );
  lines.push("");

  lines.push(`## Harness recommendations (${result.recommendations.length})`);
  lines.push("");
  if (result.recommendations.length === 0) {
    lines.push("_No actionable recommendations from this session._");
  } else {
    for (const r of result.recommendations) lines.push(renderRecommendation(r));
  }
  lines.push("");

  if (result.parseWarnings.length > 0) {
    lines.push(`## Parse warnings (${result.parseWarnings.length})`);
    lines.push("");
    for (const w of result.parseWarnings) {
      lines.push(`- **${w.level}**: ${w.message}${w.line ? ` (line ${w.line})` : ""}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function renderSignalRow(s: Signal): string {
  const desc = s.description.replace(/\|/g, "\\|");
  const entries = s.entryIds.slice(0, 4).map((e) => `\`${e.slice(0, 8)}\``).join(", ") +
    (s.entryIds.length > 4 ? `, +${s.entryIds.length - 4}` : "");
  return `| \`${s.id}\` | ${s.severity} | ${desc} | ${entries} |`;
}

function renderRecommendation(r: HarnessRecommendation): string {
  const lines: string[] = [];
  lines.push("");
  lines.push(`### Recommendation: ${r.concern} (${r.severity}, ${r.occurrenceCount} occurrence(s))`);
  lines.push("");
  lines.push(`- **Signal:** \`${r.signalId}\``);
  lines.push(`- **Principle:** \`${r.principle}\` — ${r.principleShortDescription}`);
  lines.push(`- **Evidence:**`);
  for (const ev of r.evidence.split("\n")) lines.push(`  ${ev}`);
  lines.push(`- **Recommended change (\`${r.autonomyGrade}\`):** ${r.suggestedChange}`);
  lines.push(`- **Harness element:** \`${r.harnessElement}\``);
  if (r.notes.length > 0) {
    lines.push(`- **Notes:**`);
    for (const n of r.notes) lines.push(`  - ${n}`);
  }
  lines.push("");
  lines.push(
    "_To escalate this concern through the progressive-escalation phases, see `progressive-escalation-structure.md`._"
  );
  return lines.join("\n");
}
