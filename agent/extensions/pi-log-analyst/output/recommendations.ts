// Phase 1 simplified harness recommendations.
// - Maps signal types to (concern, principle, autonomyGrade, harnessElement, suggestedChange) per spec §10.1.
// - Phase 1 invariant: never emits `controlling`. If a future row defaults to controlling, downgrade and note.
// - Consults concern manifest for current phase and notes "intervention already applied" if applicable.
// - Returns recommendations + the manifest update set (concern → distinct signal type ids).

import * as path from "node:path";
import * as fs from "node:fs";
import type {
  Signal,
  HarnessRecommendation,
  AutonomyGrade,
  PrincipleCode,
  HarnessElement,
  ConcernManifest,
} from "../types.ts";
import type { ManifestUpdate } from "../ingestion/manifest.ts";

interface MappingRow {
  principle: PrincipleCode;
  principleShort: string;
  autonomyGrade: AutonomyGrade;
  harnessElement: HarnessElement;
  description: string;
  suggestedChange: string;
}

const PRINCIPLE_SHORT: Record<PrincipleCode, string> = {
  "ACP-1a": "The agent must have access to signals that a problem exists.",
  "ACP-1b": "The agent must have the tools and permissions to address the problem.",
  "AP-2": "Default to model autonomy.",
  "AP-3": "Only harness what the model doesn't already solve.",
  "AP-4": "Harness should be minimal: thin → encouraging → controlling.",
  "GAFA-5a-i": "Make clear evidence of the problem available to the agent.",
  "GAFA-5a-ii": "Encourage via good practice rather than mandates.",
  "GAFA-5a-iii": "Provide focused tools/techniques where encouragement fails.",
  "GAFA-5a-iv": "Make access to evidence mandatory where lower phases fail.",
  "GAFI-6a-i": "Allow the agent to decide how to address a known problem.",
  "GAFI-6a-ii": "Encourage via good practice where the agent doesn't address it.",
  "GAFI-6a-iii": "Provide focused tools/techniques where encouragement fails.",
  "GAFI-6a-iv": "Make remediation mandatory where lower phases fail.",
  "GAFI-6b": "If the agent lacks capability, start at GAFI-6a-iii.",
  "FUP-7": "Harness should match the model's capabilities and settings.",
  "FUP-8": "Harness should be revisited as models improve.",
  "FUP-9": "Harness should be supported by logging and analysis tools.",
};

// Spec §10.1 mapping (Phase 1 set — non-candidate signals only).
const MAPPING: Record<string, MappingRow> = {
  ERR_TOOL_FAILURE: {
    principle: "GAFI-6a-ii",
    principleShort: PRINCIPLE_SHORT["GAFI-6a-ii"],
    autonomyGrade: "encouraging",
    harnessElement: "skill",
    description: "Tool failures recurring without recovery.",
    suggestedChange:
      "Add a positive-language note in AGENTS.md or the relevant skill: 'When a tool call fails, inspect the error, fix the input, or escalate — don't proceed as if it succeeded.'",
  },
  ERR_STOP_REASON_ERROR: {
    principle: "GAFI-6a-ii",
    principleShort: PRINCIPLE_SHORT["GAFI-6a-ii"],
    autonomyGrade: "encouraging",
    harnessElement: "skill",
    description: "Assistant turns stopping with error.",
    suggestedChange:
      "Encourage the model in the relevant skill to surface the underlying error instead of retrying blindly.",
  },
  ERR_STOP_REASON_LENGTH: {
    principle: "FUP-7",
    principleShort: PRINCIPLE_SHORT["FUP-7"],
    autonomyGrade: "thin",
    harnessElement: "config",
    description: "Output truncated by length.",
    suggestedChange:
      "Consider raising the model's response budget or splitting requests; current output exceeded the cap.",
  },
  BASH_ERROR_EXIT: {
    principle: "GAFI-6a-ii",
    principleShort: PRINCIPLE_SHORT["GAFI-6a-ii"],
    autonomyGrade: "encouraging",
    harnessElement: "skill",
    description: "Bash command exited non-zero without recovery.",
    suggestedChange:
      "Encourage explicit handling of non-zero exit codes in the relevant skill (read stderr; correct or escalate).",
  },
  LOOP_TOOL_REPEAT: {
    principle: "GAFI-6a-ii",
    principleShort: PRINCIPLE_SHORT["GAFI-6a-ii"],
    autonomyGrade: "encouraging",
    harnessElement: "skill",
    description: "Same tool called repeatedly with identical arguments.",
    suggestedChange:
      "Add positive guidance: 'If a call returned the result you needed, move on; if it didn't, vary the input or try a different tool.'",
  },
  LOOP_STALL: {
    principle: "GAFA-5a-ii",
    principleShort: PRINCIPLE_SHORT["GAFA-5a-ii"],
    autonomyGrade: "encouraging",
    harnessElement: "skill",
    description: "Multiple consecutive turns with no productive tool call.",
    suggestedChange:
      "Encourage periodic self-check: 'If you've been thinking for several turns without acting, summarise what you know and pick the next concrete step.'",
  },
  CONTEXT_NEAR_LIMIT: {
    principle: "FUP-7",
    principleShort: PRINCIPLE_SHORT["FUP-7"],
    autonomyGrade: "thin",
    harnessElement: "config",
    description: "Input nearing the model's context window.",
    suggestedChange:
      "Review compaction strategy; consider a model with a larger context window for sessions that routinely approach the limit.",
  },
  CONTEXT_COMPACTED: {
    principle: "FUP-8",
    principleShort: PRINCIPLE_SHORT["FUP-8"],
    autonomyGrade: "thin",
    harnessElement: "config",
    description: "Session was compacted; pre-compaction context may be lost.",
    suggestedChange:
      "If compactions are frequent in this kind of work, consider durable notes (skills, files) so important context survives.",
  },
  COST_HIGH: {
    principle: "AP-4",
    principleShort: PRINCIPLE_SHORT["AP-4"],
    autonomyGrade: "thin",
    harnessElement: "config",
    description: "Session cost above configured threshold.",
    suggestedChange:
      "Inspect whether a cheaper model tier would have sufficed for parts of this session, or whether per-turn analysis was excessive.",
  },
  THINKING_OFF: {
    principle: "ACP-1a",
    principleShort: PRINCIPLE_SHORT["ACP-1a"],
    autonomyGrade: "encouraging",
    harnessElement: "skill",
    description: "Thinking level was off and the session subsequently errored.",
    suggestedChange:
      "Encourage enabling thinking for tasks of this complexity; the model's reasoning often prevents the kinds of errors observed.",
  },
};

const PHASE_RANK: Record<string, number> = {
  thin: 0,
  "encouraging-language": 1,
  "encouraging-tools": 2,
  encouraging: 1, // historical alias used in §10.1 grades
  controlling: 3,
};

function loadSignalConcerns(): Record<string, string> {
  try {
    const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
    const p = path.join(here, "..", "signal-concerns.json");
    return JSON.parse(fs.readFileSync(p, "utf8")) as Record<string, string>;
  } catch (err) {
    throw new Error(`pi-log-analyst: failed to load signal-concerns.json — ${err instanceof Error ? err.message : String(err)}`);
  }
}

const SIGNAL_CONCERNS = loadSignalConcerns();

export interface BuildRecommendationsResult {
  recommendations: HarnessRecommendation[];
  manifestUpdates: ManifestUpdate[];
}

export function buildRecommendations(
  signals: Signal[],
  manifest: ConcernManifest | undefined
): BuildRecommendationsResult {
  // Group by signal type id, non-candidate only.
  const byType = new Map<string, Signal[]>();
  for (const s of signals) {
    if (s.candidate) continue;
    const arr = byType.get(s.id) ?? [];
    arr.push(s);
    byType.set(s.id, arr);
  }

  const recommendations: HarnessRecommendation[] = [];
  const concernToSignalTypes = new Map<string, Set<string>>();

  for (const [signalId, group] of byType.entries()) {
    const concern = SIGNAL_CONCERNS[signalId];
    if (!concern) continue; // info-only signals (e.g. MODEL_SWITCH) — no recommendation.
    const row = MAPPING[signalId];
    if (!row) continue; // unmapped signal — no recommendation.

    let autonomyGrade: AutonomyGrade = row.autonomyGrade;
    const notes: string[] = [];

    // Phase 1 invariant: never emit "controlling".
    if (autonomyGrade === "controlling") {
      autonomyGrade = "encouraging";
      notes.push(
        "Default mapping was `controlling`; downgraded to `encouraging` per Phase 1 invariant (no controlling recommendations until multi-session evidence exists)."
      );
    }

    if (manifest && manifest[concern]) {
      const currentPhase = manifest[concern].phase;
      const currentRank = PHASE_RANK[currentPhase] ?? 0;
      const recRank = PHASE_RANK[autonomyGrade] ?? 0;
      if (currentRank >= recRank) {
        notes.push(
          `Concern \`${concern}\` is already at phase \`${currentPhase}\` (≥ recommended \`${autonomyGrade}\`); intervention already applied. Recurrence count: ${
            manifest[concern].signalRecurrenceCounts[signalId] ?? 0
          }.`
        );
      }
    } else {
      notes.push(
        "Cross-session recurrence data unavailable for this concern (no manifest entry yet). Recommendation is based on this session only."
      );
    }

    // Severity = max severity in group.
    const sevOrder = ["info", "low", "medium", "high", "critical"];
    let maxSev = group[0].severity;
    for (const s of group) {
      if (sevOrder.indexOf(s.severity) > sevOrder.indexOf(maxSev)) maxSev = s.severity;
    }

    const evidence = group
      .slice(0, 3)
      .map((s) => `• ${s.evidence}`)
      .join("\n");

    recommendations.push({
      signalId,
      concern,
      severity: maxSev,
      occurrenceCount: group.length,
      principle: row.principle,
      principleShortDescription: row.principleShort,
      description: row.description,
      rationale: `Detected ${group.length} occurrence(s) of \`${signalId}\` on the active branch.`,
      evidence,
      harnessElement: row.harnessElement,
      suggestedChange: row.suggestedChange,
      autonomyGrade,
      notes,
    });

    const set = concernToSignalTypes.get(concern) ?? new Set<string>();
    set.add(signalId);
    concernToSignalTypes.set(concern, set);
  }

  const manifestUpdates: ManifestUpdate[] = [];
  for (const [concern, signalTypeIds] of concernToSignalTypes.entries()) {
    manifestUpdates.push({ concern, signalTypeIds });
  }

  return { recommendations, manifestUpdates };
}
