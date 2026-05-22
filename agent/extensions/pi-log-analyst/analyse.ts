// High-level analysis orchestrator. Pure (no extension API), so it's testable and reusable
// from both tool calls and CLI.

import * as fs from "node:fs";
import * as fsp from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";
import { MAX_LIST_ITEMS } from "./config.ts";
import type { AnalysisResult, AnalystConfig, ParseWarning } from "./types.ts";
import { parseSession } from "./ingestion/parser.ts";
import { extractTraces } from "./ingestion/reasoning.ts";
import { updateManifest } from "./ingestion/manifest.ts";
import { runDetectors } from "./detection/index.ts";
import { buildRecommendations } from "./output/recommendations.ts";
import { writeFindings } from "./output/findings.ts";

const SEV_ORDER = ["info", "low", "medium", "high", "critical"];

export interface AnalyseOptions {
  config: AnalystConfig;
  writeOutput?: boolean; // default true
  signal?: AbortSignal;
  /** Optional file writer for dependency injection (Gate 6: withFileMutationQueue in index.ts). */
  fileWriter?: import("./output/findings.ts").FileWriter;
}

export interface AnalyseOutcome {
  result: AnalysisResult;
  jsonPath?: string;
  mdPath?: string;
  manifestUpdated: boolean;
  manifestError?: string;
}

export async function analyseSessionLog(
  sessionPath: string,
  opts: AnalyseOptions
): Promise<AnalyseOutcome> {
  if (opts.signal?.aborted) throw new Error("Cancelled");
  const cfg = opts.config;
  const ctx = await parseSession(sessionPath, {
    contextWindowFraction: cfg.deterministic.contextWindowFraction,
    contextWindowOverrides: cfg.deterministic.contextWindowOverrides,
    manifestPath: cfg.manifestPath,
    maxTraceLength: cfg.reasoning.maxTraceLength,
    signal: opts.signal,
  });

  const dc = {
    ctx,
    config: {
      loopRepeatThreshold: cfg.deterministic.loopRepeatThreshold,
      stallTurnThreshold: cfg.deterministic.stallTurnThreshold,
      additionalProductiveTools: cfg.deterministic.additionalProductiveTools,
      costThreshold: cfg.deterministic.costThreshold,
      contextWindowFraction: cfg.deterministic.contextWindowFraction,
      disabledSignalIds: cfg.deterministic.disabledSignalIds,
    },
  };
  const allSignals = runDetectors(dc);
  const minSev = SEV_ORDER.indexOf(cfg.severityThreshold);
  const filtered = allSignals.filter((s) => SEV_ORDER.indexOf(s.severity) >= minSev || s.severity === "info");
  // Note: info-level signals (CONTEXT_COMPACTED, COST_HIGH, MODEL_SWITCH) are kept regardless of threshold;
  // they convey useful context even when the user filters above medium.

  const { recommendations, manifestUpdates } = buildRecommendations(filtered, ctx.concernManifest);

  const result: AnalysisResult = {
    sessionId: ctx.header.id,
    sessionPath,
    analysedAt: new Date().toISOString(),
    mode: "deterministic",
    signals: filtered,
    recommendations,
    parseWarnings: ctx.parseWarnings,
    modelHistory: ctx.modelHistory,
    usageSummary: ctx.usageSummary,
  };

  let jsonPath: string | undefined;
  let mdPath: string | undefined;
  if (opts.writeOutput !== false && cfg.actions.writeFindings) {
    const fmt =
      typeof cfg.actions.writeFindings === "object" && cfg.actions.writeFindings.format
        ? cfg.actions.writeFindings.format
        : "both";
    const dir =
      typeof cfg.actions.writeFindings === "object" && cfg.actions.writeFindings.path
        ? cfg.actions.writeFindings.path
        : cfg.outputDir;
    const written = await writeFindings(result, dir, fmt, opts.fileWriter);
    jsonPath = written.jsonPath;
    mdPath = written.mdPath;
  }

  let manifestUpdated = false;
  let manifestError: string | undefined;
  if (cfg.actions.harnessRecommendations && manifestUpdates.length > 0) {
    try {
      await updateManifest(cfg.manifestPath, ctx.header.id, manifestUpdates, ctx.concernManifest);
      manifestUpdated = true;
    } catch (e: any) {
      manifestError = String(e?.message ?? e);
    }
  }

  return { result, jsonPath, mdPath, manifestUpdated, manifestError };
}

// ── Helper: list_sessions ───────────────────────────────────────────────────

export interface SessionListing {
  path: string;
  timestamp: string;
  preview: string;
  hasThinking: boolean;
}

export async function listSessions(
  options: { all?: boolean; limit?: number; cwd?: string } = {}
): Promise<SessionListing[]> {
  // TODO(v0.2): replace with pi.listSessions() once the SDK exposes a session-enumeration API.
  // Currently scrapes ~/.pi/agent/sessions/ directly; fragile if pi changes storage layout.
  const limit = options.limit ?? MAX_LIST_ITEMS;
  const root = path.join(os.homedir(), ".pi", "agent", "sessions");
  let files: string[] = [];
  try {
    files = await collectJsonl(root);
  } catch {
    return [];
  }
  // Read first line for header; tolerate failures.
  const items: SessionListing[] = [];
  for (const f of files) {
    let timestamp = "";
    let preview = "";
    let hasThinking = false;
    let fileCwd: string | undefined;
    try {
      const stat = await fsp.stat(f);
      timestamp = stat.mtime.toISOString();
      const head = await readFirstNLines(f, 200);
      for (const line of head) {
        if (!line.trim()) continue;
        let obj: any;
        try { obj = JSON.parse(line); } catch { continue; }
        if (obj.type === "session") {
          timestamp = obj.timestamp ?? timestamp;
          fileCwd = obj.cwd;
        }
        if (!preview && obj.type === "message" && obj.message?.role === "user") {
          const c = obj.message.content;
          preview = (typeof c === "string" ? c : JSON.stringify(c)).slice(0, 100);
        }
        if (obj.type === "message" && obj.message?.role === "assistant") {
          const blocks = obj.message.content;
          if (Array.isArray(blocks)) {
            for (const b of blocks) if (b?.type === "thinking") { hasThinking = true; break; }
          }
        }
        if (preview && hasThinking) break;
      }
    } catch { /* ignore */ }

    // Project filter: when all !== true and cwd is known, skip sessions from other projects.
    if (options.all !== true && options.cwd && fileCwd && fileCwd !== options.cwd) continue;

    items.push({ path: f, timestamp, preview, hasThinking });
  }
  items.sort((a, b) => b.timestamp.localeCompare(a.timestamp));
  return items.slice(0, limit);
}

async function collectJsonl(dir: string): Promise<string[]> {
  const out: string[] = [];
  const entries = await fsp.readdir(dir, { withFileTypes: true }).catch(() => []);
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) out.push(...(await collectJsonl(p)));
    else if (e.isFile() && p.endsWith(".jsonl")) out.push(p);
  }
  return out;
}

async function readFirstNLines(filePath: string, n: number): Promise<string[]> {
  // Cheap implementation: read up to 64KB and split.
  const fd = await fsp.open(filePath, "r");
  try {
    const buf = Buffer.alloc(64 * 1024);
    const { bytesRead } = await fd.read(buf, 0, buf.length, 0);
    const text = buf.subarray(0, bytesRead).toString("utf8");
    return text.split(/\r?\n/).slice(0, n);
  } finally {
    await fd.close();
  }
}

// ── Helper: extract_reasoning_traces ────────────────────────────────────────

export async function extractReasoningTraces(
  sessionPath: string,
  options: { includeMetadata?: boolean; maxTraceLength?: number; signal?: AbortSignal } = {}
) {
  const ctx = await parseSession(sessionPath, { maxTraceLength: options.maxTraceLength ?? 10000, signal: options.signal });
  const traces = ctx.traces;
  if (options.includeMetadata === false) {
    return { traces: traces.map((t) => ({ text: t.text })) };
  }
  return { traces };
}
