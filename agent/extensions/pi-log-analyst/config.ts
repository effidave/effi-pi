// Phase 1 default config and resolver.

import * as os from "node:os";
import * as path from "node:path";
import type { AnalystConfig } from "./types.ts";

/** Hard cap on session listings — used by both analyse.ts helper and the list_sessions tool. */
export const MAX_LIST_ITEMS = 50;

export function defaultConfig(): AnalystConfig {
  const home = os.homedir();
  return {
    mode: "deterministic",
    severityThreshold: "low",
    actions: {
      writeFindings: true,
      harnessRecommendations: true,
    },
    reasoning: {
      extract: true,
      maxTraceLength: 10000,
    },
    deterministic: {
      loopRepeatThreshold: 3,
      stallTurnThreshold: 4,
      additionalProductiveTools: [],
      costThreshold: 0.5,
      contextWindowFraction: 0.8,
      contextWindowOverrides: {},
      contextEntriesPerSignal: 3,
      disabledSignalIds: [],
    },
    outputDir: path.join(home, ".pi", "agent", "log-analysis"),
    manifestPath: path.join(home, ".pi", "agent", "concerns", "manifest.json"),
  };
}

export function mergeConfig(
  defaults: AnalystConfig,
  overrides: Partial<AnalystConfig> | undefined
): AnalystConfig {
  if (!overrides) return defaults;
  return {
    ...defaults,
    ...overrides,
    actions: { ...defaults.actions, ...(overrides.actions ?? {}) },
    reasoning: { ...defaults.reasoning, ...(overrides.reasoning ?? {}) },
    deterministic: { ...defaults.deterministic, ...(overrides.deterministic ?? {}) },
  };
}
