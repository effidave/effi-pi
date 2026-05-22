// Detector helpers and registry.

import { randomUUID } from "node:crypto";
import type { Signal, Severity, SessionContext } from "../types.ts";

export interface DetectorContext {
  ctx: SessionContext;
  config: {
    loopRepeatThreshold: number;
    stallTurnThreshold: number;
    additionalProductiveTools: string[];
    costThreshold: number;
    contextWindowFraction: number;
    disabledSignalIds: string[];
  };
}

export type Detector = (dc: DetectorContext) => Signal[];

export function makeSignal(args: {
  id: string;
  severity: Severity;
  description: string;
  evidence: string;
  entryIds: string[];
  recommendation: string;
}): Signal {
  return {
    instanceId: randomUUID(),
    id: args.id,
    source: "deterministic",
    severity: args.severity,
    candidate: false,
    description: args.description,
    evidence: args.evidence,
    entryIds: args.entryIds,
    recommendation: args.recommendation,
  };
}
