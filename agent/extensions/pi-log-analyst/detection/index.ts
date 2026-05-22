// Detector registry: runs all Phase 1 detectors and returns the combined Signal[].

import type { Signal } from "../types.ts";
import type { DetectorContext } from "./base.ts";
import { detectErrors } from "./error.ts";
import { detectLoops } from "./loop.ts";
import { detectContextAndCost } from "./context.ts";

export function runDetectors(dc: DetectorContext): Signal[] {
  const all: Signal[] = [];
  all.push(...detectErrors(dc));
  all.push(...detectLoops(dc));
  all.push(...detectContextAndCost(dc));
  return all;
}
