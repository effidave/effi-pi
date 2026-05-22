// Concern manifest reader + Phase 1 limited writer.
// - Read: load JSON, return ConcernManifest or undefined.
// - Write (Phase 1): atomically update lastReviewedSessionId and increment signalRecurrenceCounts
//   for the affected concerns. Does NOT write `phase` or `escalationHistory` (Phase 2).

import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import type { ConcernManifest, ConcernManifestEntry, ParseWarning } from "../types.ts";

export async function readManifest(
  manifestPath: string,
  warnings: ParseWarning[]
): Promise<ConcernManifest | undefined> {
  try {
    const raw = await fsp.readFile(manifestPath, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as ConcernManifest;
    }
    warnings.push({
      level: "warn",
      message: `Concern manifest at ${manifestPath} is malformed (not an object); cross-session recommendation grading will be skipped.`,
    });
    return undefined;
  } catch (err: any) {
    if (err && err.code === "ENOENT") return undefined;
    warnings.push({
      level: "warn",
      message: `Concern manifest at ${manifestPath} could not be read: ${String(err?.message ?? err)}; cross-session grading will be skipped.`,
    });
    return undefined;
  }
}

export interface ManifestUpdate {
  concern: string;
  signalTypeIds: Set<string>; // distinct signal types to increment by 1 (per run, not per occurrence)
}

/**
 * Atomic write of the manifest with the given updates applied.
 * Writes to a temp sibling and renames. Failures throw — caller decides whether to surface.
 */
export async function updateManifest(
  manifestPath: string,
  sessionId: string,
  updates: ManifestUpdate[],
  existing: ConcernManifest | undefined
): Promise<void> {
  const next: ConcernManifest = JSON.parse(JSON.stringify(existing ?? {}));
  for (const u of updates) {
    const entry: ConcernManifestEntry = next[u.concern] ?? {
      phase: "thin",
      since: new Date().toISOString(),
      escalationHistory: [],
      signalRecurrenceCounts: {},
      lastReviewedSessionId: "",
    };
    entry.lastReviewedSessionId = sessionId;
    for (const sigId of u.signalTypeIds) {
      entry.signalRecurrenceCounts[sigId] = (entry.signalRecurrenceCounts[sigId] ?? 0) + 1;
    }
    next[u.concern] = entry;
  }

  await fsp.mkdir(path.dirname(manifestPath), { recursive: true });
  const tmp = path.join(
    path.dirname(manifestPath),
    `.manifest.tmp.${process.pid}.${Date.now()}`
  );
  await fsp.writeFile(tmp, JSON.stringify(next, null, 2) + "\n", "utf8");
  await fsp.rename(tmp, manifestPath);
}
