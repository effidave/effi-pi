/**
 * pi-log-analyst — Extension Entrypoint
 *
 * Three additive read-only tools (analyse_session_log, list_sessions,
 * extract_reasoning_traces) and four CLI flags. No slash commands, no event
 * handlers, no message renderers, no before_agent_start injection.
 *
 * ─── MHP / DAL inventory (read MHP.md for full rationale) ────────────────────────
 *
 * Every harness element in this extension is at FYI level (pure capability
 * or operator-facing help). The previous version carried Good-practice
 * `promptGuidelines`, two `registerCommand` handlers and their message
 * renderers; all were removed after the MHP rubric was tightened to require
 * verifiable session-log evidence for every Good-practice / Rules item.
 * None of those items had such evidence. Per MHP §5 (minimal harness), an
 * unjustified intervention should not exist — deletion is the principled
 * response. See MHP.md for the full table and the re-introduction protocol
 * (cite a session-log file:line, add a DAL comment with evidence + downgrade
 * condition, then re-add the element).
 *
 * The extension remains useful: the three tools provide the capability to
 * inspect session logs; bare `description` + `promptSnippet` text gives the
 * minimum ACP-compliant awareness that the capability exists. No element
 * imposes a behavioural ask on the agent.
 */

import { isAbsolute, resolve } from "node:path";
import { writeFile } from "node:fs/promises";
import {
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  formatSize,
  truncateHead,
  withFileMutationQueue,
} from "@earendil-works/pi-coding-agent";
import type {
  ExtensionAPI,
} from "@earendil-works/pi-coding-agent";
import { StringEnum } from "@earendil-works/pi-ai";
import { Text } from "@earendil-works/pi-tui";
import { Type } from "typebox";

import {
  analyseSessionLog,
  extractReasoningTraces,
  listSessions,
} from "./analyse.ts";
import { defaultConfig, MAX_LIST_ITEMS, mergeConfig } from "./config.ts";
import type {
  AnalystConfig,
  HarnessRecommendation,
  ReasoningTrace,
  Signal,
} from "./types.ts";

// ── *Details types (exported for downstream tool_result middleware) ───────────

/** Details shape for analyse_session_log tool results (schemaVersion 1). */
export interface AnalyseDetails {
  schemaVersion: 1;
  counts: { signals: number; recommendations: number };
  /** Top signals (capped at MAX_SIGNALS). Sort: severity desc. */
  signals: Pick<Signal, "id" | "severity" | "description" | "entryIds">[];
  /** Top recommendations (capped at MAX_RECOMMENDATIONS). */
  recommendations: Pick<
    HarnessRecommendation,
    "signalId" | "severity" | "principle" | "description" | "suggestedChange"
  >[];
  paths: { json?: string; md?: string };
  truncated: boolean; // any list was capped
}

/** Details shape for list_sessions tool results (schemaVersion 1). */
export interface ListSessionsDetails {
  schemaVersion: 1;
  items: Array<{
    path: string;
    timestamp: string;
    preview: string;
    hasThinking: boolean;
  }>;
  total: number;
  truncated: boolean;
}

/** Details shape for extract_reasoning_traces tool results (schemaVersion 1). */
export interface ExtractTracesDetails {
  schemaVersion: 1;
  traces: ReasoningTrace[];
  total: number;
  truncated: boolean; // list was capped or any trace was truncated
  /** When truncated, path to the on-disk JSON containing the full (un-capped) trace list. */
  tracesPath?: string;
}

// ── Constants ─────────────────────────────────────────────────────────────────

const MAX_SIGNALS = 200;
const MAX_RECOMMENDATIONS = 100;
// MAX_LIST_ITEMS imported from config.ts (shared with analyse.ts helper to avoid split-brain defaults)
const MAX_TRACES = 50;

/**
 * Gate 6: File writer that wraps withFileMutationQueue.
 * Passed to analyseSessionLog so it participates in pi's per-file write queue.
 * Docs: "pass the resolved absolute path to withFileMutationQueue".
 */
const queuedWriter = (filePath: string, content: string) =>
  withFileMutationQueue(filePath, () => writeFile(filePath, content, "utf-8"));

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Strip a leading '@' and resolve relative paths against cwd. */
function normalisePath(raw: string, cwd: string): string {
  let p = raw.replace(/^@/, "").trim();
  if (!isAbsolute(p)) p = resolve(cwd, p);
  return p;
}

function buildConfig(pi: ExtensionAPI, overrides?: Partial<AnalystConfig>): AnalystConfig {
  const sev = pi.getFlag("log-analyst-severity") as string | undefined;
  const disabledRaw = pi.getFlag("log-analyst-disabled-signals") as string | undefined;
  const extraRaw = pi.getFlag("log-analyst-extra-productive-tools") as string | undefined;
  const disabledSignalIds = disabledRaw ? disabledRaw.split(",").map((s) => s.trim()).filter(Boolean) : [];
  const additionalProductiveTools = extraRaw ? extraRaw.split(",").map((s) => s.trim()).filter(Boolean) : [];
  return mergeConfig(defaultConfig(), {
    ...(sev ? { severityThreshold: sev as AnalystConfig["severityThreshold"] } : {}),
    ...(disabledSignalIds.length || additionalProductiveTools.length ? {
      deterministic: { disabledSignalIds, additionalProductiveTools } as AnalystConfig["deterministic"],
    } : {}),
    ...overrides,
  });
}

// ── Extension ─────────────────────────────────────────────────────────────────

export default function (pi: ExtensionAPI) {
  // ── CLI flags ────────────────────────────────────────────────────────────

  // ── registerFlag block ───────────────────────────────────────────────────
  //
  // DAL: FYI — these four flag descriptions are user-facing CLI help text,
  // surfaced by `pi --help` and the settings UI. They do not change agent
  // behaviour on their own; they only let the user/operator override defaults.
  // No observed failure addressed; no behavioural ask of the agent. Pure
  // capability disclosure (ACP: "awareness of the requirement from the
  // information provided in the prompt / configuration").
  //
  // (M7 note: these were previously dead config knobs in a settings file;
  // exposing them as flags lets users tune behaviour without editing source.)

  pi.registerFlag("log-analyst-severity", {
    description: "Minimum severity level for reported signals (info | low | medium | high)",
    type: "string",
    default: "low",
  });

  pi.registerFlag("log-analyst-auto-analyse", {
    description: "If true, automatically run analyse_session_log on session_shutdown (v0.2: handler not yet wired).",
    type: "boolean",
    default: false,
  });

  pi.registerFlag("log-analyst-disabled-signals", {
    description: "Comma-separated list of signal IDs to suppress (e.g. ERR_TOOL_FAILURE,LOOP_STALL)",
    type: "string",
    default: "",
  });

  pi.registerFlag("log-analyst-extra-productive-tools", {
    description: "Comma-separated list of additional tool names treated as 'productive' for loop detection",
    type: "string",
    default: "",
  });

  // ── Tools ────────────────────────────────────────────────────────────────

  // ── analyse_session_log tool ─────────────────────────────────────────────
  //
  // DAL: FYI (description, promptSnippet) — capability disclosure only. No
  // promptGuidelines: encouragement-level guidance was removed under the
  // tightened MHP rubric because no verifiable session-log evidence was
  // available to justify it. The tool itself remains as a capability; the
  // bare description is the minimum ACP-compliant disclosure.

  pi.registerTool({
    name: "analyse_session_log",
    label: "Analyse Session Log",
    description:
      "Analyse a pi session log file (.jsonl) for quality signals and harness improvement recommendations. " +
      "Returns signals (anti-patterns, errors, context issues) and actionable recommendations. " +
      "Phase 1: deterministic analysis only, no LLM calls.",
    promptSnippet: "Analyse a pi .jsonl session log for quality signals and harness recommendations",
    parameters: Type.Object({
      sessionPath: Type.String({
        description:
          "Absolute path to a .jsonl session file, or 'current' to use the active session. " +
          "Relative paths are resolved against the current working directory.",
      }),
      severityThreshold: Type.Optional(
        StringEnum(["info", "low", "medium", "high"] as const, {
          description:
            "Minimum severity level to include in results. Defaults to the --log-analyst-severity flag value.",
        })
      ),
    }),

    async execute(_id, params, signal, _onUpdate, ctx) {
      if (signal?.aborted) throw new Error("Cancelled");

      const config = buildConfig(pi, params.severityThreshold ? { severityThreshold: params.severityThreshold } : undefined);

      // Resolve path
      let sessionPath: string;
      if (params.sessionPath === "current") {
        const sf = ctx.sessionManager.getSessionFile?.();
        if (!sf) throw new Error("No active session file. Pass an absolute .jsonl path instead.");
        sessionPath = sf;
      } else {
        sessionPath = normalisePath(params.sessionPath, ctx.cwd);
      }

      const out = await analyseSessionLog(sessionPath, { config, signal, fileWriter: queuedWriter });

      // ── Collect and cap ────────────────────────────────────────────────
      const allSignals = out.result.signals;
      const allRecs = out.result.recommendations;

      const cappedSignals = allSignals.slice(0, MAX_SIGNALS);
      const cappedRecs = allRecs.slice(0, MAX_RECOMMENDATIONS);

      const truncated = allSignals.length > MAX_SIGNALS || allRecs.length > MAX_RECOMMENDATIONS;

      // ── Build text content ─────────────────────────────────────────────
      const lines: string[] = [
        `**Analysed:** ${sessionPath}`,
        `**Signals:** ${allSignals.length} total (showing ${cappedSignals.length})`,
        `**Recommendations:** ${allRecs.length} total (showing ${cappedRecs.length})`,
      ];

      if (cappedSignals.length > 0) {
        lines.push("", "**Top signals:**");
        for (const s of cappedSignals.slice(0, 20)) {
          lines.push(`- [${s.severity}] ${s.id}: ${s.description}`);
        }
        if (cappedSignals.length > 20) {
          lines.push(`  …and ${cappedSignals.length - 20} more (see output files)`);
        }
      }

      if (out.jsonPath) lines.push("", `**JSON:** ${out.jsonPath}`);
      if (out.mdPath) lines.push(`**Markdown:** ${out.mdPath}`);
      if (out.manifestUpdated) lines.push("Concern manifest updated.");
      if (out.manifestError) lines.push(`Manifest update failed: ${out.manifestError}`);
      if (truncated) {
        lines.push(
          `\n[Output capped: ${allSignals.length} signals / ${allRecs.length} recommendations. Full detail in output files.]`
        );
      }

      const rawText = lines.join("\n");
      const tr = truncateHead(rawText, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
      let text = tr.content;
      if (tr.truncated) {
        text += `\n\n[Text truncated: ${tr.outputLines}/${tr.totalLines} lines, ${formatSize(tr.outputBytes)}/${formatSize(tr.totalBytes)}. Full output: ${out.mdPath ?? "see output directory"}]`;
      }

      const details: AnalyseDetails = {
        schemaVersion: 1,
        counts: {
          signals: allSignals.length,
          recommendations: allRecs.length,
        },
        signals: cappedSignals.map((s) => ({
          id: s.id,
          severity: s.severity,
          description: s.description,
          entryIds: s.entryIds,
        })),
        recommendations: cappedRecs.map((r) => ({
          signalId: r.signalId,
          severity: r.severity,
          principle: r.principle,
          description: r.description,
          suggestedChange: r.suggestedChange,
        })),
        paths: { json: out.jsonPath, md: out.mdPath },
        truncated,
      };

      return { content: [{ type: "text", text }], details };
    },

    // Gate 7: custom rendering
    renderCall(args, theme) {
      let content = theme.fg("toolTitle", theme.bold("analyse_session_log "));
      const p = String(args?.sessionPath ?? "");
      content += theme.fg("muted", p.length > 60 ? `...${p.slice(-57)}` : p);
      return new Text(content, 0, 0);
    },
    renderResult(result, { expanded, isPartial }, theme) {
      if (isPartial) return new Text(theme.fg("warning", "Analysing..."), 0, 0);
      const d = result.details as AnalyseDetails | undefined;
      if (!d) return new Text(String(result.content?.[0]?.text ?? ""), 0, 0);

      const sevColor = (sev: string) =>
        sev === "high" ? "error" : sev === "medium" ? "warning" : "muted";

      let text = theme.fg("accent", `${d.counts.signals} signal(s)`) +
        theme.fg("muted", ` + ${d.counts.recommendations} recommendation(s)`);
      if (d.truncated) text += theme.fg("dim", " (capped)");
      if (d.paths.md) text += "\n" + theme.fg("dim", `Report: ${d.paths.md}`);

      if (expanded && d.signals.length > 0) {
        text += "\n";
        for (const s of d.signals.slice(0, 10)) {
          text += `\n${theme.fg(sevColor(s.severity), `[${s.severity}]`)} ${theme.fg("muted", s.id)} ${s.description}`;
        }
        if (d.counts.signals > 10) {
          text += theme.fg("dim", `\n  ...and ${d.counts.signals - 10} more`);
        }
      }
      return new Text(text, 0, 0);
    },
  });

  // ─────────────────────────────────────────────────────────────────────────

  // ── list_sessions tool ───────────────────────────────────────────────────
  //
  // DAL: FYI (description, promptSnippet) — capability disclosure only. No
  // promptGuidelines (see analyse_session_log for the rationale).

  pi.registerTool({
    name: "list_sessions",
    label: "List Sessions",
    description:
      "List available pi session files. Returns paths, timestamps, and first-message previews, most recent first.",
    promptSnippet: "List available pi session files with timestamps and previews",
    parameters: Type.Object({
      all: Type.Optional(
        Type.Boolean({
          description: "If true, list sessions from all projects instead of just the current project.",
        })
      ),
      limit: Type.Optional(
        Type.Number({
          description: `Maximum number of sessions to return. Defaults to ${MAX_LIST_ITEMS}.`,
        })
      ),
    }),

    async execute(_id, params, signal, _onUpdate, ctx) {
      if (signal?.aborted) throw new Error("Cancelled");

      const cap = Math.min(params.limit ?? MAX_LIST_ITEMS, MAX_LIST_ITEMS);
      // TODO(v0.2): list_sessions tool name collides with any future pi built-in; see ROADMAP §8.5 for namespacing plan.
      // Pass ctx.cwd so filtering by project works when all !== true.
      const all = await listSessions({ all: params.all, limit: cap + 1, cwd: ctx.cwd }); // fetch one extra to detect truncation

      const truncated = all.length > cap;
      const items = all.slice(0, cap);

      const lines = items
        .slice(0, 10)
        .map(
          (i) =>
            `- ${i.timestamp}${i.hasThinking ? " [thinking]" : ""} ${i.path}\n  ${i.preview}`
        )
        .join("\n");

      const text = lines || "No sessions found.";
      const tr = truncateHead(text, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
      let content = tr.content;
      if (tr.truncated) {
        content += `\n[Truncated: ${formatSize(tr.outputBytes)}/${formatSize(tr.totalBytes)}]`;
      }

      const details: ListSessionsDetails = {
        schemaVersion: 1,
        items: items.map((i) => ({
          path: i.path,
          timestamp: i.timestamp,
          preview: i.preview,
          hasThinking: i.hasThinking,
        })),
        total: items.length, // total returned (may be less than all-time count)
        truncated,
      };

      return { content: [{ type: "text", text: content }], details };
    },

    renderCall(_args, theme) {
      return new Text(theme.fg("toolTitle", theme.bold("list_sessions")), 0, 0);
    },
    renderResult(result, { expanded, isPartial }, theme) {
      if (isPartial) return new Text(theme.fg("warning", "Listing..."), 0, 0);
      const d = result.details as ListSessionsDetails | undefined;
      if (!d) return new Text(String(result.content?.[0]?.text ?? ""), 0, 0);
      let text = theme.fg("accent", `${d.total} session(s)`);
      if (d.truncated) text += theme.fg("dim", " (truncated)");
      if (expanded) {
        for (const item of d.items.slice(0, 8)) {
          text += `\n${theme.fg("muted", item.timestamp)}${item.hasThinking ? " [thinking]" : ""} ${theme.fg("dim", item.path)}`;
        }
        if (d.total > 8) text += theme.fg("dim", `\n  ...and ${d.total - 8} more`);
      }
      return new Text(text, 0, 0);
    },
  });

  // ─────────────────────────────────────────────────────────────────────────

  // ── extract_reasoning_traces tool ────────────────────────────────────────
  //
  // DAL: FYI (description, promptSnippet) — capability disclosure only. No
  // promptGuidelines (see analyse_session_log for the rationale).

  pi.registerTool({
    name: "extract_reasoning_traces",
    label: "Extract Reasoning Traces",
    description:
      "Extract all reasoning/thinking traces from a pi session log's active branch. " +
      "Returns trace text and metadata for each thinking block.",
    promptSnippet: "Extract reasoning/thinking traces from a pi session log",
    parameters: Type.Object({
      sessionPath: Type.String({
        description: "Absolute path to a .jsonl session file.",
      }),
      includeMetadata: Type.Optional(
        Type.Boolean({
          description:
            "If true (default), return full trace metadata (model, thinkingLevel, turnIndex). " +
            "Set false to return only the trace text.",
        })
      ),
      maxTraceLength: Type.Optional(
        Type.Number({
          description:
            "Maximum characters per individual trace. Longer traces are truncated. Default: 10000.",
        })
      ),
    }),

    async execute(_id, params, signal, _onUpdate, ctx) {
      if (signal?.aborted) throw new Error("Cancelled");

      const sessionPath = normalisePath(params.sessionPath, ctx.cwd);
      const out = await extractReasoningTraces(sessionPath, {
        includeMetadata: params.includeMetadata,
        maxTraceLength: params.maxTraceLength,
        signal,
      });

      const allTraces = out.traces as ReasoningTrace[];
      const truncated = allTraces.length > MAX_TRACES;
      const cappedTraces = allTraces.slice(0, MAX_TRACES);

      // When the list is capped, persist the FULL set next to the session log
      // so the agent has a path to the dropped traces. Mirrors how
      // analyse_session_log surfaces its JSON/MD output paths.
      let tracesPath: string | undefined;
      if (truncated) {
        tracesPath = `${sessionPath}.traces.json`;
        try {
          await queuedWriter(
            tracesPath,
            JSON.stringify(
              {
                schemaVersion: 1,
                sessionPath,
                total: allTraces.length,
                traces: allTraces,
              },
              null,
              2
            )
          );
        } catch (err) {
          // Best-effort persistence: if the write fails (e.g. read-only FS),
          // surface the error in the text summary but still return the capped
          // traces so the agent has *something* to work with.
          tracesPath = undefined;
          if (signal?.aborted) throw err;
        }
      }

      // Build a richer text summary (apply truncateHead on the joined preview
      // so the text payload itself respects DEFAULT_MAX_BYTES / DEFAULT_MAX_LINES).
      const previewLines: string[] = [];
      previewLines.push(
        truncated
          ? `${allTraces.length} trace(s) found; showing first ${MAX_TRACES} in details.`
          : `${allTraces.length} trace(s) extracted.`
      );
      if (tracesPath) {
        previewLines.push(`Full trace list written to: ${tracesPath}`);
      } else if (truncated) {
        previewLines.push(
          `[Full trace list could not be persisted; only the first ${MAX_TRACES} are returned in details.]`
        );
      }
      for (const [i, t] of cappedTraces.slice(0, 5).entries()) {
        const head = t.text.slice(0, 200).replace(/\s+/g, " ").trim();
        previewLines.push(`\n[${i + 1}] turn ${t.turnIndex} (${t.model}): ${head}${t.text.length > 200 ? " …" : ""}`);
      }

      const rawText = previewLines.join("\n");
      const tr = truncateHead(rawText, { maxLines: DEFAULT_MAX_LINES, maxBytes: DEFAULT_MAX_BYTES });
      let text = tr.content;
      if (tr.truncated) {
        text += `\n\n[Text truncated: ${tr.outputLines}/${tr.totalLines} lines, ${formatSize(tr.outputBytes)}/${formatSize(tr.totalBytes)}. Full trace list: ${tracesPath ?? "see details payload"}]`;
      }

      const details: ExtractTracesDetails = {
        schemaVersion: 1,
        traces: cappedTraces,
        total: allTraces.length,
        truncated,
        ...(tracesPath ? { tracesPath } : {}),
      };

      return { content: [{ type: "text", text }], details };
    },

    renderCall(args, theme) {
      let content = theme.fg("toolTitle", theme.bold("extract_reasoning_traces "));
      const p = String(args?.sessionPath ?? "");
      content += theme.fg("muted", p.length > 50 ? `...${p.slice(-47)}` : p);
      return new Text(content, 0, 0);
    },
    renderResult(result, { expanded, isPartial }, theme) {
      if (isPartial) return new Text(theme.fg("warning", "Extracting..."), 0, 0);
      const d = result.details as ExtractTracesDetails | undefined;
      if (!d) return new Text(String(result.content?.[0]?.text ?? ""), 0, 0);
      let text = theme.fg("accent", `${d.total} trace(s)`);
      if (d.truncated) text += theme.fg("dim", " (capped)");
      if (expanded) {
        for (const t of d.traces.slice(0, 3)) {
          const preview = t.text.slice(0, 120).replace(/\n/g, " ");
          text += `\n${theme.fg("muted", `turn ${t.turnIndex}, ${t.model}:`)}`;
          text += `\n  ${theme.fg("dim", preview)}${t.text.length > 120 ? " ..." : ""}`;
        }
        if (d.total > 3) text += theme.fg("dim", `\n  ...and ${d.total - 3} more`);
      }
      return new Text(text, 0, 0);
    },
  });

}
