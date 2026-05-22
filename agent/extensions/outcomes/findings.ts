/**
 * findings.ts — Write and parse the grader findings file.
 *
 * Format: YAML frontmatter + prose body.
 * The extension reads only the frontmatter; the prose is for human review.
 * No external YAML dependency — handwritten scalar+array parser.
 */

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import type { Verdict } from "./state.ts";

// ── Types ──────────────────────────────────────────────────────────────────

export interface CriterionResult {
  id: string;
  status: "satisfied" | "needs_revision";
  feedback?: string;
}

export interface FindingsFrontmatter {
  verdict: Verdict;
  iteration: number;
  criteria_results: CriterionResult[];
}

export interface ParsedFindings {
  frontmatter: FindingsFrontmatter;
  body: string;
}

// ── Write ──────────────────────────────────────────────────────────────────

/**
 * Write a findings file atomically (tmp → rename).
 * Creates parent directory if missing.
 */
export function writeFindings(
  filePath: string,
  frontmatter: FindingsFrontmatter,
  body: string
): void {
  mkdirSync(dirname(filePath), { recursive: true });
  const content = serializeFrontmatter(frontmatter) + "\n" + body.trim() + "\n";
  const tmp = join(tmpdir(), `outcomes-findings-${Date.now()}.tmp`);
  writeFileSync(tmp, content, "utf-8");
  renameSync(tmp, filePath);
}

function serializeFrontmatter(fm: FindingsFrontmatter): string {
  const lines = ["---"];
  lines.push(`verdict: ${fm.verdict}`);
  lines.push(`iteration: ${fm.iteration}`);
  lines.push("criteria_results:");
  for (const cr of fm.criteria_results) {
    lines.push(`  - id: ${cr.id}`);
    lines.push(`    status: ${cr.status}`);
    if (cr.feedback) {
      // Inline scalar — escape any newlines by replacing with space
      lines.push(`    feedback: "${cr.feedback.replace(/\n/g, " ").replace(/"/g, '\\"')}"`);
    }
  }
  lines.push("---");
  return lines.join("\n");
}

// ── Parse ──────────────────────────────────────────────────────────────────

/**
 * Parse a findings file. Throws if:
 *   - File does not exist
 *   - Frontmatter is missing or malformed
 *   - Required fields (verdict, iteration) are absent
 */
export function parseFindings(filePath: string): ParsedFindings {
  if (!existsSync(filePath)) {
    throw new Error(`Findings file not found: ${filePath}`);
  }

  const content = readFileSync(filePath, "utf-8");
  const { frontmatterText, body } = splitFrontmatter(content);

  if (!frontmatterText) {
    throw new Error(
      `Findings file is missing YAML frontmatter (expected --- ... --- block at top): ${filePath}`
    );
  }

  const frontmatter = parseFrontmatterText(frontmatterText, filePath);
  return { frontmatter, body };
}

/** Split a file into frontmatter text (between --- markers) and body. */
function splitFrontmatter(content: string): {
  frontmatterText: string | null;
  body: string;
} {
  const lines = content.split("\n");
  if (lines[0]?.trim() !== "---") {
    return { frontmatterText: null, body: content };
  }

  let closingIdx = -1;
  for (let i = 1; i < lines.length; i++) {
    if (lines[i]?.trim() === "---") {
      closingIdx = i;
      break;
    }
  }

  if (closingIdx === -1) {
    return { frontmatterText: null, body: content };
  }

  const frontmatterText = lines.slice(1, closingIdx).join("\n");
  const body = lines.slice(closingIdx + 1).join("\n").trim();
  return { frontmatterText, body };
}

/**
 * Minimal YAML parser for the findings frontmatter.
 * Supports: scalar key:value, one-level arrays of inline mappings.
 */
function parseFrontmatterText(text: string, filePath: string): FindingsFrontmatter {
  const lines = text.split("\n");

  // Top-level scalar fields
  let verdict: string | undefined;
  let iteration: number | undefined;
  const criteria_results: CriterionResult[] = [];

  let inCriteriaResults = false;
  let currentCriterion: Partial<CriterionResult> | null = null;

  for (const raw of lines) {
    const line = raw; // preserve indentation for context

    // Top-level key detection
    if (/^verdict:\s*(.+)$/.test(line)) {
      verdict = line.replace(/^verdict:\s*/, "").trim();
      inCriteriaResults = false;
    } else if (/^iteration:\s*(\d+)$/.test(line)) {
      iteration = parseInt(line.replace(/^iteration:\s*/, "").trim(), 10);
      inCriteriaResults = false;
    } else if (/^criteria_results:/.test(line)) {
      inCriteriaResults = true;
    } else if (inCriteriaResults) {
      // Array entry start
      if (/^\s{2}-\s+id:\s*(.+)$/.test(line)) {
        if (currentCriterion?.id) {
          criteria_results.push(currentCriterion as CriterionResult);
        }
        currentCriterion = { id: line.replace(/^\s{2}-\s+id:\s*/, "").trim() };
      } else if (/^\s{4}status:\s*(.+)$/.test(line) && currentCriterion) {
        const s = line.replace(/^\s{4}status:\s*/, "").trim();
        currentCriterion.status =
          s === "needs_revision" ? "needs_revision" : "satisfied";
      } else if (/^\s{4}feedback:\s*(.+)$/.test(line) && currentCriterion) {
        let fb = line.replace(/^\s{4}feedback:\s*/, "").trim();
        // Strip surrounding quotes if present
        if (fb.startsWith('"') && fb.endsWith('"')) {
          fb = fb.slice(1, -1).replace(/\\"/g, '"');
        }
        currentCriterion.feedback = fb;
      }
    }
  }

  // Flush last criterion
  if (currentCriterion?.id) {
    criteria_results.push(currentCriterion as CriterionResult);
  }

  // Validate required fields
  if (!verdict || (verdict !== "satisfied" && verdict !== "needs_revision" && verdict !== "aborted")) {
    throw new Error(
      `Findings file has missing or invalid 'verdict' field (got: ${JSON.stringify(verdict)}): ${filePath}`
    );
  }
  if (iteration === undefined || isNaN(iteration)) {
    throw new Error(
      `Findings file has missing or invalid 'iteration' field: ${filePath}`
    );
  }

  return {
    verdict: verdict as Verdict,
    iteration,
    criteria_results,
  };
}
