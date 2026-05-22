// Session .jsonl parser.
// Produces a SessionContext with branch resolution, trace extraction,
// concern-state parsing, manifest read, usage summary, and toolCallId map.

import * as fsp from "node:fs/promises";
import * as path from "node:path";
import * as fs from "node:fs";
import type {
  ParsedEntry,
  ParseWarning,
  SessionContext,
  SessionHeader,
  ConcernPhase,
  AssistantMessage,
  ToolResultMessage,
  ToolCallBlock,
  ModelChange,
  ErrorEvent,
  UsageSummary,
} from "../types.ts";
import { resolveBranch } from "./branch.ts";
import { extractTraces } from "./reasoning.ts";
import { readManifest } from "./manifest.ts";

interface ParserOptions {
  contextWindowFraction?: number;
  contextWindowOverrides?: Record<string, number>;
  manifestPath?: string;
  maxTraceLength?: number;
  signal?: AbortSignal;
}

const STATIC_CONTEXT_WINDOWS: Record<string, number> = (() => {
  try {
    // Resolve relative to this file (works under tsx / node --experimental-strip-types).
    const here = path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
    const p = path.join(here, "..", "context-windows.json");
    const raw = fs.readFileSync(p, "utf8");
    const obj = JSON.parse(raw);
    delete obj._comment;
    return obj as Record<string, number>;
  } catch {
    return {};
  }
})();

export async function parseSession(
  filePath: string,
  options: ParserOptions = {}
): Promise<SessionContext> {
  const text = await fsp.readFile(filePath, "utf8");
  const lines = text.split(/\r?\n/);
  const warnings: ParseWarning[] = [];
  const entries: ParsedEntry[] = [];
  let header: SessionHeader | undefined;

  for (let i = 0; i < lines.length; i++) {
    if (i % 100 === 0 && options.signal?.aborted) throw new Error("Cancelled");
    const line = lines[i];
    if (!line.trim()) continue;
    let obj: any;
    try {
      obj = JSON.parse(line);
    } catch (e: any) {
      warnings.push({
        level: "warn",
        message: `Malformed JSON on line ${i + 1}: ${String(e?.message ?? e)}`,
        line: i + 1,
        raw: line.slice(0, 200),
      });
      continue;
    }
    if (!obj || typeof obj !== "object" || typeof obj.type !== "string") {
      warnings.push({
        level: "warn",
        message: `Entry on line ${i + 1} missing 'type' field; skipped.`,
        line: i + 1,
      });
      continue;
    }
    if (obj.type === "session") {
      // First-line header; not part of the entry graph.
      header = obj as SessionHeader;
      continue;
    }
    // Entries below need an id (most do); allow missing id for resilience.
    entries.push(obj as ParsedEntry);
  }

  if (!header) {
    // Empty or header-less file.
    header = {
      type: "session",
      id: "unknown",
      timestamp: new Date(0).toISOString(),
    } as SessionHeader;
    if (entries.length === 0) {
      warnings.push({ level: "info", message: "Empty session file." });
    } else {
      warnings.push({ level: "warn", message: "Session file has no header entry." });
    }
  }
  if (header.version !== undefined && header.version < 3) {
    warnings.push({
      level: "info",
      message: `Session is version ${header.version}; auto-migration may be needed.`,
    });
  }

  const branch = resolveBranch(entries, warnings);
  const traces = extractTraces(branch, options.maxTraceLength ?? 10000);

  // Build toolCallId → call info map across the branch (§5.1.6).
  const toolCallById = new Map<
    string,
    { toolName: string; arguments: unknown; assistantEntryId: string }
  >();
  for (const e of branch) {
    if (e.type !== "message") continue;
    const msg = e.message;
    if (!msg || msg.role !== "assistant") continue;
    const am = msg as AssistantMessage;
    const blocks = Array.isArray(am.content) ? am.content : [];
    for (const b of blocks) {
      if (!b || (b as any).type !== "toolCall") continue;
      const tc = b as ToolCallBlock;
      const cid = tc.toolCallId ?? tc.id;
      if (!cid) continue;
      toolCallById.set(cid, {
        toolName: tc.name,
        arguments: tc.arguments ?? tc.input ?? {},
        assistantEntryId: e.id,
      });
    }
  }

  // Concern-state custom entries (scanned across all entries; last write per concern wins).
  // Spec §4.2.2 says "on the active branch", but `custom` entries don't sit in CONVERSATION_TYPES
  // and are excluded from branch traversal. For Phase 1 we relax to "anywhere in the file" since
  // the manifest is a single shared store regardless; later phases can refine via parent-chain check.
  const concernPhases: Record<string, ConcernPhase> = {};
  const concernEntries = entries
    .filter((e) => e.type === "custom" && (e as any).customType === "concern-state")
    .sort((a, b) => String((a as any).timestamp).localeCompare(String((b as any).timestamp)));
  for (const e of concernEntries) {
    const data = (e as any).data ?? {};
    if (typeof data.concern === "string" && typeof data.phase === "string") {
      concernPhases[data.concern] = {
        phase: data.phase,
        since: typeof data.since === "string" ? data.since : (e as any).timestamp,
      };
    }
  }

  // Model history + most recent model + usage summary + error events + tool freq.
  const modelHistory: ModelChange[] = [];
  for (const e of branch) {
    if (e.type === "model_change") {
      modelHistory.push({
        entryId: e.id,
        timestamp: e.timestamp,
        provider: e.provider,
        modelId: e.modelId,
      });
    }
  }
  let lastTurnInputTokens: number | undefined;
  const usage: UsageSummary = {
    totalInput: 0,
    totalOutput: 0,
    totalCacheRead: 0,
    totalCacheCreated: 0,
    estimatedCostUsd: 0,
    turnCount: 0,
  };
  const errorEvents: ErrorEvent[] = [];
  const toolCallFrequency: Record<string, number> = {};
  let mostRecentModelId: string | undefined;
  let mostRecentProvider: string | undefined;

  for (const e of branch) {
    if (e.type !== "message") continue;
    const msg = e.message;
    if (!msg) continue;
    if (msg.role === "assistant") {
      const am = msg as AssistantMessage;
      usage.turnCount += 1;
      if (am.usage) {
        if (typeof am.usage.input === "number") {
          usage.totalInput += am.usage.input;
          lastTurnInputTokens = am.usage.input;
        }
        if (typeof am.usage.output === "number") usage.totalOutput += am.usage.output;
        if (typeof am.usage.cacheRead === "number") usage.totalCacheRead += am.usage.cacheRead;
        if (typeof am.usage.cacheCreated === "number") usage.totalCacheCreated += am.usage.cacheCreated;
        if (typeof am.usage.costUsd === "number") usage.estimatedCostUsd += am.usage.costUsd;
      }
      if (am.model) mostRecentModelId = am.model;
      if (am.provider) mostRecentProvider = am.provider;
      // Tool call frequency (from this assistant's content blocks).
      const blocks = Array.isArray(am.content) ? am.content : [];
      for (const b of blocks) {
        if (b && (b as any).type === "toolCall") {
          const name = (b as ToolCallBlock).name;
          toolCallFrequency[name] = (toolCallFrequency[name] ?? 0) + 1;
        }
      }
      if (am.stopReason === "error") {
        errorEvents.push({
          entryId: e.id,
          kind: "stop_reason_error",
          detail: am.errorMessage ?? "stopReason=error",
          timestamp: e.timestamp,
        });
      } else if (am.stopReason === "length") {
        errorEvents.push({
          entryId: e.id,
          kind: "stop_reason_length",
          detail: "stopReason=length",
          timestamp: e.timestamp,
        });
      }
    } else if (msg.role === "toolResult") {
      const tr = msg as ToolResultMessage;
      if (tr.isError) {
        errorEvents.push({
          entryId: e.id,
          kind: "tool_error",
          detail: `${tr.toolName} returned isError`,
          timestamp: e.timestamp,
        });
      }
    }
  }

  // Resolve context window for the most recent model.
  let contextWindowTokens: number | undefined;
  if (mostRecentModelId) {
    const overrides = options.contextWindowOverrides ?? {};
    if (overrides[mostRecentModelId]) contextWindowTokens = overrides[mostRecentModelId];
    else if (STATIC_CONTEXT_WINDOWS[mostRecentModelId])
      contextWindowTokens = STATIC_CONTEXT_WINDOWS[mostRecentModelId];
    else {
      // Try a loose match (some providers prefix model names like "anthropic/claude-...").
      const stripped = mostRecentModelId.split("/").pop()!;
      if (overrides[stripped]) contextWindowTokens = overrides[stripped];
      else if (STATIC_CONTEXT_WINDOWS[stripped]) contextWindowTokens = STATIC_CONTEXT_WINDOWS[stripped];
    }
    if (!contextWindowTokens) {
      warnings.push({
        level: "warn",
        message: `Could not resolve context window for model \`${mostRecentModelId}\`; CONTEXT_NEAR_LIMIT skipped.`,
      });
    }
  }

  // Session duration.
  let sessionDurationMs = 0;
  if (branch.length > 0) {
    const first = Date.parse((branch[0] as any).timestamp ?? header.timestamp);
    const last = Date.parse((branch[branch.length - 1] as any).timestamp ?? header.timestamp);
    if (!Number.isNaN(first) && !Number.isNaN(last)) sessionDurationMs = Math.max(0, last - first);
  }

  // Concern manifest read (optional).
  let concernManifest;
  if (options.manifestPath) {
    concernManifest = await readManifest(options.manifestPath, warnings);
  }

  return {
    header,
    filePath,
    entries,
    branch,
    traces,
    usageSummary: usage,
    modelHistory,
    errorEvents,
    toolCallFrequency,
    sessionDurationMs,
    parseWarnings: warnings,
    contextWindowTokens,
    lastTurnInputTokens,
    concernPhases,
    concernManifest,
    toolCallById,
  };
}
