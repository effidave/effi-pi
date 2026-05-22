/**
 * wp — Watcher Project extension
 *
 * Phase 0 + Phase 1 MVP. See plan: ./PLAN.md
 * (mirror at C:\Users\DavidSant\watchers\aaa-fwext.plan.md for mobile access)
 *
 * Provides:
 *   - Custom tools wrapping the existing effi_watch.cli (wp_open, wp_process,
 *     wp_observe, wp_append, wp_close, wp_status_tool).
 *   - Project-as-first-class commands: /wp <new|list|switch|status|help>.
 *   - Project-routing tools (wp_send, wp_pin, wp_share).
 *   - Project-routing event log at <base>.events.jsonl (additive only — does
 *     not duplicate anything pi already records in session JSONL).
 *
 * Project layout (under C:\Users\DavidSant\watchers):
 *   <base>-low.md    \
 *   <base>-med.md     >  tier files (each watched by its own pi session)
 *   <base>-hi.md     /
 *   <base>.shared.md       — shared scratchpad
 *   <base>.pinned.md       — pinned facts (later phases auto-prepend to wp_send)
 *   <base>.manifest.json   — project metadata (also used to enumerate projects)
 *   <base>.events.jsonl    — project-routing event log
 *
 * The active project for a pi session is stored via pi.appendEntry so it
 * survives /reload but stays per-session.
 */

import * as fs from "node:fs";
import * as path from "node:path";
import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";
import {
  truncateHead,
  DEFAULT_MAX_BYTES,
  DEFAULT_MAX_LINES,
  formatSize,
} from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { StringEnum } from "@earendil-works/pi-ai";
import { Text } from "@earendil-works/pi-tui";
import { openCongoPicker } from "./congo-picker.ts";
import {
  appendOpenerNode,
  applyDirective,
  buildCongoList,
  buildPathSet,
  countOpenersInBranch,
  filterContext,
  getLatestNodeId,
  getOpenerPreviews,
  loadCongoState,
  makeSentinelJson,
  parseCliWaitResult,
  parseDirective,
  reconcileWithSession,
  saveCongoState,
  type CongoState,
  type Directive,
} from "./congo.ts";

// ─── config ──────────────────────────────────────────────────────────────

const WATCHERS_DIR = "C:\\Users\\DavidSant\\watchers";
const EFFI_PY = "C:\\Users\\DavidSant\\effi-watch\\.venv\\Scripts\\python.exe";
const EFFI_CLI_ARGS = ["-m", "effi_watch.cli"];
const REPLY_PY = "C:\\Users\\DavidSant\\effi-watch\\reply.py";
const TIERS = ["low", "med", "hi"] as const;
type Tier = (typeof TIERS)[number];

const ACTIVE_PROJECT_ENTRY = "wp-active-project";
// Triple-> as the sentinel; assembled at runtime so this source file itself
// never contains the literal trigger token at end of any watched file.
const TRIGGER = ">" + ">" + ">";

// ─── types ───────────────────────────────────────────────────────────────

interface Manifest {
  name: string;
  base: string; // base name (e.g. "aaa-fwext")
  prefix: string;
  created: string;
  tiers: Record<Tier, { file: string; defaultModel?: string }>;
  shared: string;
  pinned: string;
  notes?: string;
}

interface EventEntry {
  ts: string;
  kind:
    | "project_create"
    | "switch"
    | "send"
    | "pin"
    | "share"
    | "open"
    | "close"
    | "error";
  project?: string;
  tier?: Tier;
  routing?: "manual" | "prefix" | "agent" | "tool";
  concurrency_state?: string;
  preview?: string;
  session_file?: string;
  detail?: string;
}

// ─── path helpers ────────────────────────────────────────────────────────

function projectFiles(base: string) {
  const p = (suffix: string) => path.join(WATCHERS_DIR, `${base}${suffix}`);
  return {
    base,
    manifest: p(".manifest.json"),
    events: p(".events.jsonl"),
    shared: p(".shared.md"),
    pinned: p(".pinned.md"),
    tiers: {
      low: p("-low.md"),
      med: p("-med.md"),
      hi: p("-hi.md"),
    } as Record<Tier, string>,
  };
}

function readManifest(base: string): Manifest | null {
  const f = projectFiles(base).manifest;
  try {
    return JSON.parse(fs.readFileSync(f, "utf-8")) as Manifest;
  } catch {
    return null;
  }
}

function listProjects(): Manifest[] {
  if (!fs.existsSync(WATCHERS_DIR)) return [];
  const out: Manifest[] = [];
  for (const entry of fs.readdirSync(WATCHERS_DIR)) {
    if (!entry.endsWith(".manifest.json")) continue;
    const base = entry.slice(0, -".manifest.json".length);
    const m = readManifest(base);
    if (m) out.push(m);
  }
  return out.sort((a, b) => a.name.localeCompare(b.name));
}

// ─── event log (best-effort, never throws) ───────────────────────────────

function logEvent(base: string, entry: Omit<EventEntry, "ts">) {
  const f = projectFiles(base).events;
  const line =
    JSON.stringify({ ts: new Date().toISOString(), ...entry }) + "\n";
  try {
    fs.appendFileSync(f, line, "utf-8");
  } catch {}
}

// ─── effi cli wrapper (uses pi.exec for proper signal/timeout) ───────────

interface CliResult {
  ok: boolean;
  stdout: string;
  stderr: string;
  parsed?: any;
  exitCode: number | null;
}

async function runEffi(
  pi: ExtensionAPI,
  args: string[],
  opts: { signal?: AbortSignal; timeout?: number } = {},
): Promise<CliResult> {
  const { signal, timeout = 30_000 } = opts;
  try {
    const r = await pi.exec(EFFI_PY, [...EFFI_CLI_ARGS, ...args], {
      signal,
      timeout,
    });
    let parsed: any;
    try {
      parsed = JSON.parse(r.stdout);
    } catch {}
    return {
      ok: r.code === 0,
      stdout: r.stdout,
      stderr: r.stderr,
      exitCode: r.code,
      parsed,
    };
  } catch (e: any) {
    return {
      ok: false,
      stdout: "",
      stderr: e?.message ?? String(e),
      exitCode: null,
    };
  }
}

async function runReply(
  pi: ExtensionAPI,
  filepath: string,
  modelId: string,
  content: string,
  files?: string,
  opts: { signal?: AbortSignal; timeout?: number } = {},
): Promise<CliResult> {
  const { signal, timeout = 30_000 } = opts;
  const args = [
    REPLY_PY,
    "--filepath",
    filepath,
    "--model-id",
    modelId,
    "--content",
    content,
  ];
  if (files) args.push("--files", files);
  try {
    const r = await pi.exec(EFFI_PY, args, { signal, timeout });
    let parsed: any;
    try {
      parsed = JSON.parse(r.stdout);
    } catch {}
    return {
      ok: r.code === 0,
      stdout: r.stdout,
      stderr: r.stderr,
      exitCode: r.code,
      parsed,
    };
  } catch (e: any) {
    return {
      ok: false,
      stdout: "",
      stderr: e?.message ?? String(e),
      exitCode: null,
    };
  }
}

// ─── output truncation helper ────────────────────────────────────────────

function maybeTruncate(text: string): string {
  const t = truncateHead(text, {
    maxLines: DEFAULT_MAX_LINES,
    maxBytes: DEFAULT_MAX_BYTES,
  });
  if (!t.truncated) return t.content;
  return (
    t.content +
    `\n\n[Output truncated: ${t.outputLines} of ${t.totalLines} lines, ${formatSize(t.outputBytes)} of ${formatSize(t.totalBytes)}.]`
  );
}

// ─── active-project state (per pi session) ───────────────────────────────

function readActiveProject(ctx: ExtensionContext): string | null {
  // Walk current branch newest-first for the most recent active-project marker.
  // Using getBranch (not getEntries) so forks/branches stay isolated.
  const entries = ctx.sessionManager.getBranch();
  for (let i = entries.length - 1; i >= 0; i--) {
    const e: any = entries[i];
    if (e?.type === "custom" && e?.customType === ACTIVE_PROJECT_ENTRY) {
      const data = e.data as { base?: string } | undefined;
      if (data?.base) return data.base;
    }
  }
  return null;
}

function setActiveProject(pi: ExtensionAPI, base: string) {
  pi.appendEntry(ACTIVE_PROJECT_ENTRY, { base });
}

// ─── concurrency awareness (cheap mid-flight heuristic) ──────────────────

/**
 * A tier file is "mid-flight" if it ends with the trigger token (instruction
 * sent, not yet replied). The watcher loop strips/processes the token before
 * appending its reply.
 */
function tierMidFlight(tierFile: string): boolean {
  try {
    if (!fs.existsSync(tierFile)) return false;
    const text = fs.readFileSync(tierFile, "utf-8");
    return text.trimEnd().endsWith(TRIGGER);
  } catch {
    return false;
  }
}

// ─── reply-block detection (non-destructive) ─────────────────────────────

/**
 * Find the most recent [reply-start] / [reply-end] block in `text` whose
 * end byte offset is strictly past `baselineBytes`. Returns null if none.
 */
function findNewReply(
  text: string,
  baselineBytes: number,
): { start: number; end: number; body: string } | null {
  const endMarker = "[reply-end]";
  const startMarker = "[reply-start]";
  let searchFrom = text.length;
  while (searchFrom > 0) {
    const endIdx = text.lastIndexOf(endMarker, searchFrom - 1);
    if (endIdx === -1) return null;
    const endPos = endIdx + endMarker.length;
    const endByteOffset = Buffer.byteLength(text.slice(0, endPos), "utf-8");
    if (endByteOffset <= baselineBytes) return null;
    const startIdx = text.lastIndexOf(startMarker, endIdx);
    if (startIdx === -1) {
      searchFrom = endIdx;
      continue;
    }
    const bodyStart = startIdx + startMarker.length;
    return {
      start: startIdx,
      end: endPos,
      body: text.slice(bodyStart, endIdx).trim(),
    };
  }
  return null;
}

// ─── extension entry ─────────────────────────────────────────────────────

export default function (pi: ExtensionAPI) {
  // ─────────────────────────────────────────────────
  // Shared renderResult helper for tools that touch congo state.
  //
  // Reads a congoState snapshot from `result.details.congoState` (attached
  // by the tool_result interceptor below) and appends a small footer to the
  // tool's content so the current context-filter state is visible in TUI
  // and HTML /export. Discussion: ~/watchers/aaa-treefix-hi.md (2026-05-19,
  // "rework Congo to use renderResult").
  // ─────────────────────────────────────────────────
  function renderCongoFooter(
    result: { content?: Array<{ type: string; text?: string }>; details?: unknown },
    theme: { fg: (slot: string, text: string) => string },
  ): Text {
    const text = result.content?.[0]?.text ?? "";
    const details = (result.details ?? {}) as {
      congoState?: CongoState;
      congoTransition?: string;
      congoPathNodeIds?: number[];
      congoOffPathNodeIds?: number[];
    };
    const cs = details.congoState;
    if (!cs) {
      return new Text(text, 0, 0);
    }
    const anchor = cs.anchorNodeId ?? "∅";
    const branchCount = cs.nodes.filter((n) => n.parentId === cs.anchorNodeId).length;
    const offPath = details.congoOffPathNodeIds;
    const offPathStr =
      offPath && offPath.length > 0
        ? ` · filtered-out=[${offPath.join(",")}]`
        : "";
    const summary =
      `mode=${cs.mode}` +
      ` · anchor=${anchor}` +
      ` · ${cs.nodes.length} node${cs.nodes.length === 1 ? "" : "s"}` +
      (branchCount > 0 ? ` · ${branchCount} branch${branchCount === 1 ? "" : "es"} off anchor` : "") +
      offPathStr;
    const transitionLine = details.congoTransition
      ? "\n" + theme.fg("muted", `transition: ${details.congoTransition}`)
      : "";
    const footer =
      "\n\n" +
      theme.fg("dim", "── Congo ──") +
      "\n" +
      theme.fg("muted", summary) +
      transitionLine;
    return new Text(text + footer, 0, 0);
  }

  // ─────────────────────────────────────────────────
  // Phase 0: thin tool wrappers around effi_watch
  // ──────────────────────────────────────────────────

  pi.registerTool({
    name: "wp_open",
    label: "wp: open watcher",
    description:
      "Register a watcher on a markdown file (writes the gitcfg sidecar, starts git_sync).",
    promptSnippet:
      "Open a markdown file as a watcher (raw effi_watch.cli wrapper)",
    promptGuidelines: [
      "FYI: On Windows, bash strips backslashes from unquoted paths; wp_open's filepath tool argument bypasses shell parsing entirely.",
    ],
    parameters: Type.Object({
      filepath: Type.String({ description: "Absolute path to the .md file" }),
    }),
    async execute(_id, params, signal) {
      const r = await runEffi(pi, ["open", "--filepath", params.filepath], {
        signal,
      });
      return {
        content: [
          {
            type: "text",
            text: maybeTruncate(r.stdout || r.stderr || "(no output)"),
          },
        ],
        details: { ok: r.ok, parsed: r.parsed, exitCode: r.exitCode },
      };
    },
  });

  pi.registerTool({
    name: "wp_process",
    label: "wp: wait & process instruction",
    description:
      "Block until the trigger token appears in the file, CONSUME it (rewriting it to a `<<< [processed ...]` marker), and return the instruction. Default timeout 600s. WORKER-SESSION ONLY: call this only from the dedicated pi session whose job is to handle that tier file. NEVER call this from an orchestrator session that just dispatched via wp_send — it will steal the trigger and the worker will never wake. To monitor a tier non-destructively from an orchestrator, use wp_observe.",
    promptSnippet:
      "Block on a watcher file until an instruction arrives, consuming the trigger (worker sessions only)",
    promptGuidelines: [
      "Rules: DO NOT call wp_process on a tier file you are dispatching to with wp_send. wp_process consumes the trigger and the worker session will never wake; use wp_observe to monitor a worker's reply non-destructively.",
      "Good practice: A successful agent invoking wp_process is the worker session that owns a tier file (started via the file-watching skill or equivalent). Orchestrator sessions reach for wp_observe instead.",
      "FYI: On Windows, bash strips backslashes from unquoted paths; wp_process's filepath tool argument bypasses shell parsing entirely.",
    ],
    parameters: Type.Object({
      filepath: Type.String(),
      timeout: Type.Optional(
        Type.Number({ description: "seconds, default 600" }),
      ),
      poll_interval: Type.Optional(
        Type.Number({ description: "seconds between polls, default 5" }),
      ),
    }),
    async execute(_id, params, signal) {
      const args = [
        "wait",
        "--filepath",
        params.filepath,
        "--timeout",
        String(params.timeout ?? 600),
        "--poll-interval",
        String(params.poll_interval ?? 5),
      ];
      const r = await runEffi(pi, args, {
        signal,
        timeout: (params.timeout ?? 600) * 1000 + 10_000,
      });
      return {
        content: [
          {
            type: "text",
            text: maybeTruncate(r.stdout || r.stderr || "(no output)"),
          },
        ],
        details: { ok: r.ok, parsed: r.parsed, exitCode: r.exitCode },
      };
    },
    renderResult: (result, _opts, theme) => renderCongoFooter(result as any, theme),
  });

  pi.registerTool({
    name: "wp_append",
    label: "wp: append reply",
    description:
      "Append a reply to a watched file using reply.py. Wraps with the standard reply markers and footer.",
    promptSnippet:
      "Append a reply to a watched markdown file (handles markers/footer)",
    promptGuidelines: [
      "FYI: On Windows, bash strips backslashes from unquoted paths; wp_append's filepath tool argument bypasses shell parsing entirely.",
    ],
    parameters: Type.Object({
      filepath: Type.String(),
      content: Type.String({
        description: "Reply body (no markers, no footer)",
      }),
      files: Type.Optional(
        Type.String({ description: "Comma-separated list of files edited" }),
      ),
    }),
    async execute(_id, params, signal, _onUpdate, ctx) {
      const modelId = ctx.model?.id ?? "unknown";
      const r = await runReply(
        pi,
        params.filepath,
        modelId,
        params.content,
        params.files,
        { signal },
      );
      return {
        content: [
          {
            type: "text",
            text: maybeTruncate(r.stdout || r.stderr || "(no output)"),
          },
        ],
        details: { ok: r.ok, parsed: r.parsed, exitCode: r.exitCode },
      };
    },
  });

  pi.registerTool({
    name: "wp_close",
    label: "wp: close watcher",
    description:
      "Disable git sync for a watched file (does not delete the file).",
    promptSnippet: "Close a watcher (raw effi_watch.cli wrapper)",
    parameters: Type.Object({ filepath: Type.String() }),
    async execute(_id, params, signal) {
      const r = await runEffi(pi, ["close", "--filepath", params.filepath], {
        signal,
      });
      return {
        content: [
          {
            type: "text",
            text: maybeTruncate(r.stdout || r.stderr || "(no output)"),
          },
        ],
        details: { ok: r.ok, parsed: r.parsed, exitCode: r.exitCode },
      };
    },
  });

  pi.registerTool({
    name: "wp_observe",
    label: "wp: observe reply (non-consuming)",
    description:
      "Poll a watched tier file for a NEW reply block (between the standard `[reply-start]` / `[reply-end]` markers) appearing after a given byte offset. Does NOT touch the trigger — safe for the orchestrator to call after wp_send to monitor what a worker session produces. If `since_offset` is omitted, the file's current size is captured at call time and used as the baseline. If `tier` is given (and there's an active project), `filepath` may be omitted. Returns the new reply text on success, or a timeout indicator.",
    promptSnippet:
      "Poll a watched file for a new reply block without consuming the trigger (orchestrator-safe monitor)",
    promptGuidelines: [
      "Good practice: After wp_send, a successful agent uses wp_observe to wait for the worker's reply.",
      "Rules: DO NOT call wp_process from the orchestrator after wp_send — it would consume the trigger and the worker would never wake. wp_observe is the non-destructive monitor.",
    ],
    parameters: Type.Object({
      filepath: Type.Optional(Type.String()),
      tier: Type.Optional(StringEnum(["low", "med", "hi"] as const)),
      since_offset: Type.Optional(
        Type.Number({
          description:
            "Byte offset; only reply blocks whose `[reply-end]` marker ends after this offset are returned. Defaults to current file size at call time.",
        }),
      ),
      timeout: Type.Optional(
        Type.Number({ description: "seconds, default 600" }),
      ),
      poll_interval: Type.Optional(
        Type.Number({ description: "seconds between polls, default 5" }),
      ),
    }),
    async execute(_id, params, signal, _onUpdate, ctx) {
      let filepath = params.filepath;
      if (!filepath) {
        if (!params.tier) {
          throw new Error("wp_observe: provide either `filepath` or `tier`.");
        }
        const base = readActiveProject(ctx);
        if (!base) throw new Error("wp_observe: no active wp project; pass `filepath` instead.");
        const m = readManifest(base);
        if (!m) throw new Error(`wp_observe: manifest missing for project ${base}.`);
        filepath = m.tiers[params.tier].file;
      }
      if (!fs.existsSync(filepath)) {
        throw new Error(`wp_observe: file not found: ${filepath}`);
      }
      const timeoutS = params.timeout ?? 600;
      const pollS = params.poll_interval ?? 5;
      const baseline =
        params.since_offset ?? fs.statSync(filepath).size;

      const start = Date.now();
      while (true) {
        if (signal?.aborted) throw new Error("wp_observe: aborted");
        const elapsed = (Date.now() - start) / 1000;
        if (elapsed >= timeoutS) {
          return {
            content: [
              {
                type: "text",
                text: `wp_observe: timed out after ${timeoutS}s. baseline=${baseline}, current_size=${fs.statSync(filepath).size}, file=${filepath}`,
              },
            ],
            details: {
              found: false,
              filepath,
              baseline,
              timeoutS,
            },
          };
        }
      try {
          const text = fs.readFileSync(filepath, "utf-8");
          const found = findNewReply(text, baseline);
          if (found) {
            return {
              content: [
                {
                  type: "text",
                  text: maybeTruncate(found.body || "(empty reply)"),
                },
              ],
              details: {
                found: true,
                filepath,
                baseline,
                reply_start: found.start,
                reply_end: found.end,
                bytes: Buffer.byteLength(found.body, "utf-8"),
              },
            };
          }
        } catch (e: any) {
          // transient; retry
        }
        const remaining = timeoutS - elapsed;
        const sleep = Math.min(pollS, Math.max(0, remaining));
        if (sleep > 0) {
          await new Promise((r) => setTimeout(r, sleep * 1000));
        }
      }
    },
  });

  pi.registerTool({
    name: "wp_status_tool",
    label: "wp: cli status",
    description: "List currently-watched files (raw effi_watch.cli status).",
    promptSnippet: "List currently-watched files (raw effi_watch.cli wrapper)",
    parameters: Type.Object({}),
    async execute(_id, _params, signal) {
      const r = await runEffi(pi, ["status"], { signal });
      return {
        content: [
          {
            type: "text",
            text: maybeTruncate(r.stdout || r.stderr || "(no output)"),
          },
        ],
        details: { ok: r.ok, parsed: r.parsed, exitCode: r.exitCode },
      };
    },
  });

  // ──────────────────────────────────────────────
  // Phase 1: project-aware routing tools
  // ──────────────────────────────────────────────

  pi.registerTool({
    name: "wp_send",
    label: "wp: send prompt",
    description:
      "Send a prompt to a tier in the active wp project. Tier resolution: explicit `tier` arg, !low/!med/!hi marker in prompt, or default 'med' (agent judgment). The prompt is appended to the tier file with the trigger token so the watcher session picks it up. Concurrency state across tiers is reported in the result.",
    promptSnippet:
      "Dispatch a prompt to a tier (low/med/hi) in the active wp project",
    promptGuidelines: [
      "Good practice: A successful agent dispatches project work to the appropriate tier with wp_send (low=mechanical, med=multi-step, hi=open-ended), choosing tier based on the instruction's complexity unless the user uses a !low/!med/!hi marker.",
      "Rules: If the prompt includes a !v marker you MUST send the prompt verbatim (without the !low/!med/!hi marker or the !v) — this is for cases where the user is explicitly controlling the prompt and does not want the agent to modify it.",
      "Good practice: When wp_send reports a non-idle concurrency_state, a thoughtful agent considers asking the user before dispatching another prompt that could conflict with the in-flight work.",
    ],
    parameters: Type.Object({
      prompt: Type.String({
        description: "The prompt body (without trigger token)",
      }),
      tier: Type.Optional(StringEnum(["low", "med", "hi"] as const)),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const base = readActiveProject(ctx);
      if (!base) {
        throw new Error(
          "No active wp project. Use /wp switch <name> or /wp new <name> first.",
        );
      }
      const m = readManifest(base);
      if (!m) throw new Error(`Manifest missing for project ${base}.`);

      // Resolve tier and routing source.
      let tier: Tier;
      let routing: "manual" | "prefix" | "agent" | "tool";
      let prompt = params.prompt;
      const m2 = prompt.match(/^!(low|med|hi)\s+/i);
      if (m2) {
        tier = m2[1].toLowerCase() as Tier;
        routing = "prefix";
        prompt = prompt.slice(m2[0].length);
      } else if (params.tier) {
        tier = params.tier;
        routing = "tool";
      } else {
        tier = "med";
        routing = "agent";
      }

      const tierFile = m.tiers[tier].file;

      // Concurrency awareness: detect mid-flight without blocking.
      let concurrency_state = "idle";
      const midFlightTiers: Tier[] = [];
      for (const t of TIERS) {
        if (tierMidFlight(m.tiers[t].file)) midFlightTiers.push(t);
      }
      if (midFlightTiers.length) {
        concurrency_state = `mid-flight: ${midFlightTiers.join(",")}`;
      }

      // Append prompt + trigger token.
      try {
        const body = `\n\n${prompt}${prompt.endsWith("\n") ? "" : "\n"}\n${TRIGGER}\n`;
        fs.appendFileSync(tierFile, body, "utf-8");
      } catch (e: any) {
        logEvent(base, {
          kind: "error",
          project: m.name,
          tier,
          detail: `append failed: ${e?.message ?? e}`,
        });
        throw new Error(`Failed to append to ${tierFile}: ${e?.message ?? e}`);
      }

      logEvent(base, {
        kind: "send",
        project: m.name,
        tier,
        routing,
        concurrency_state,
        preview: prompt.slice(0, 80),
        session_file: ctx.sessionManager.getSessionFile() ?? undefined,
      });

      const note =
        midFlightTiers.length > 0
          ? `\nNote: mid-flight on tier(s) ${midFlightTiers.join(", ")}. Consider asking the user before sending again to a busy tier.`
          : "";

      return {
        content: [
          {
            type: "text",
            text: `Dispatched to ${tier} (${tierFile}). routing=${routing}, concurrency=${concurrency_state}.${note}`,
          },
        ],
        details: {
          tier,
          routing,
          tierFile,
          concurrency_state,
          midFlightTiers,
        },
      };
    },
  });

  pi.registerTool({
    name: "wp_pin",
    label: "wp: pin fact",
    description:
      "Append a pinned fact to the active project's pinned.md (later phases will auto-prepend to wp_send).",
    promptSnippet:
      "Pin a project-level fact to the active wp project's pinned.md",
    promptGuidelines: [
      "Good practice: A successful agent uses wp_pin when the user states a durable project-level fact, decision, or constraint that should be remembered across all tiers (e.g. 'we use postgres', 'auth is handled by clerk', 'never edit src/legacy').",
    ],
    parameters: Type.Object({ fact: Type.String() }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const base = readActiveProject(ctx);
      if (!base) throw new Error("No active wp project.");
      const f = projectFiles(base).pinned;
      const line = `- ${new Date().toISOString().slice(0, 10)}: ${params.fact}\n`;
      fs.appendFileSync(f, line, "utf-8");
      logEvent(base, {
        kind: "pin",
        project: readManifest(base)?.name,
        preview: params.fact.slice(0, 80),
      });
      return {
        content: [{ type: "text", text: `Pinned to ${f}` }],
        details: { file: f },
      };
    },
  });

  pi.registerTool({
    name: "wp_share",
    label: "wp: share note",
    description: "Append a note to the active project's shared.md scratchpad.",
    promptSnippet:
      "Append to the active wp project's shared.md scratchpad (cross-tier notes)",
    promptGuidelines: [
      "Good practice: A successful agent uses wp_share to record cross-tier insights, decisions, or open questions that other tiers should see (e.g. results of an investigation, an interface contract, a question for another tier). wp_share is preferred over a plain reply when the information is relevant beyond the current tier.",
    ],
    parameters: Type.Object({
      note: Type.String(),
      section: Type.Optional(
        Type.String({
          description:
            "Optional section heading (e.g. 'decisions', 'open-questions')",
        }),
      ),
    }),
    async execute(_id, params, _signal, _onUpdate, ctx) {
      const base = readActiveProject(ctx);
      if (!base) throw new Error("No active wp project.");
      const f = projectFiles(base).shared;
      const ts = new Date().toISOString();
      const heading = params.section ? `\n### @${params.section}\n` : "";
      const block = `${heading}\n_${ts}_\n${params.note}\n`;
      fs.appendFileSync(f, block, "utf-8");
      logEvent(base, {
        kind: "share",
        project: readManifest(base)?.name,
        preview: params.note.slice(0, 80),
      });
      return {
        content: [{ type: "text", text: `Appended to ${f}` }],
        details: { file: f },
      };
    },
  });

  // ──────────────────────────────────────────────
  // Slash commands: single dispatcher /wp <sub> [args]
  // ──────────────────────────────────────────────

  type SubHandler = (args: string, ctx: any) => Promise<void> | void;

  const subSummaries: Array<{ name: string; help: string }> = [
    { name: "new <name>", help: "Scaffold a project (defaults to aaa-<name>)." },
    { name: "list", help: "List known projects." },
    { name: "switch <base>", help: "Set the active project for this session." },
    { name: "status", help: "Show active project + tier state." },
    {
      name: "observe [base] [tier]",
      help: "Watch tier file(s) for new replies (no consumption). Defaults to all tiers of the active project.",
    },
    { name: "help", help: "Show this help." },
  ];

  const subs: Record<string, SubHandler> = {
    new: async (args, ctx) => {
      const raw = args.trim();
      if (!raw) {
        ctx.ui.notify(
          "Usage: /wp new <name>  (defaults to aaa-<name>)",
          "warning",
        );
        return;
      }
      const base = raw.includes("-") ? raw : `aaa-${raw}`;
      const prefix = base.split("-")[0];
      const name = base.slice(prefix.length + 1);

      if (fs.existsSync(projectFiles(base).manifest)) {
        ctx.ui.notify(
          `Project ${base} already exists. Switching to it.`,
          "info",
        );
        setActiveProject(pi, base);
        logEvent(base, { kind: "switch", project: name });
        return;
      }

      const files = projectFiles(base);
      const now = new Date().toISOString();
      const manifest: Manifest = {
        name,
        base,
        prefix,
        created: now,
        tiers: {
          low: { file: files.tiers.low, defaultModel: "claude-haiku-4.5" },
          med: { file: files.tiers.med, defaultModel: "claude-sonnet-4.6" },
          hi: { file: files.tiers.hi, defaultModel: "claude-opus-4.7" },
        },
        shared: files.shared,
        pinned: files.pinned,
      };

      // Seed files.
      for (const t of TIERS) {
        const tf = files.tiers[t];
        if (!fs.existsSync(tf)) {
          fs.writeFileSync(
            tf,
            `# ${name} — ${t} tier\n\n_Watcher file. Append instructions ending with the trigger token._\n\n`,
            "utf-8",
          );
        }
      }
      if (!fs.existsSync(files.shared)) {
        fs.writeFileSync(
          files.shared,
          `# ${name} — shared scratchpad\n\nCross-tier notes, decisions, open questions.\n`,
          "utf-8",
        );
      }
      if (!fs.existsSync(files.pinned)) {
        fs.writeFileSync(
          files.pinned,
          `# ${name} — pinned facts\n\nFacts to keep in mind across all tiers.\n`,
          "utf-8",
        );
      }
      fs.writeFileSync(
        files.manifest,
        JSON.stringify(manifest, null, 2),
        "utf-8",
      );

      // Open each tier with effi_watch.
      const openResults: Record<string, boolean> = {};
      for (const t of TIERS) {
        const r = await runEffi(pi, ["open", "--filepath", files.tiers[t]]);
        openResults[t] = r.ok;
        logEvent(base, { kind: "open", project: name, tier: t });
      }

      setActiveProject(pi, base);
      logEvent(base, {
        kind: "project_create",
        project: name,
        detail: JSON.stringify(openResults),
      });

      ctx.ui.notify(
        [
          `Created project ${base}. Active. Tiers opened: ${Object.entries(openResults)
            .map(([t, ok]) => `${t}=${ok ? "ok" : "fail"}`)
            .join(", ")}`,
          ``,
          `IMPORTANT: tier files are not auto-staffed. Open one new pi session per tier you plan to use, and in each prompt:`,
          `  watch ${files.tiers.low} for my instructions`,
          `  watch ${files.tiers.med} for my instructions`,
          `  watch ${files.tiers.hi} for my instructions`,
          ``,
          `Then dispatch from this session with wp_send. Use wp_observe (NOT wp_process) to monitor a worker's reply non-destructively.`,
        ].join("\n"),
        "success",
      );
    },

    list: async (_args, ctx) => {
      const projects = listProjects();
      if (projects.length === 0) {
        ctx.ui.notify("No wp projects yet. Use /wp new <name>.", "info");
        return;
      }
      const active = readActiveProject(ctx);
      const lines = projects
        .map((p) => `${p.base === active ? "* " : "  "}${p.base}  (${p.name})`)
        .join("\n");
      ctx.ui.notify(`Projects:\n${lines}`, "info");
    },

    switch: async (args, ctx) => {
      const base = args.trim();
      if (!base) {
        ctx.ui.notify("Usage: /wp switch <base>", "warning");
        return;
      }
      const m = readManifest(base);
      if (!m) {
        ctx.ui.notify(`No manifest for ${base}.`, "error");
        return;
      }
      setActiveProject(pi, base);
      logEvent(base, { kind: "switch", project: m.name });
      ctx.ui.notify(`Active project: ${base}`, "success");
    },

    status: async (_args, ctx) => {
      const base = readActiveProject(ctx);
      if (!base) {
        ctx.ui.notify(
          "No active wp project. /wp new <name> or /wp switch <base>.",
          "info",
        );
        return;
      }
      const m = readManifest(base);
      if (!m) {
        ctx.ui.notify(`Manifest missing for ${base}.`, "error");
        return;
      }
      const lines = [`Active project: ${base} (${m.name})`];
      for (const t of TIERS) {
        const tf = m.tiers[t].file;
        const exists = fs.existsSync(tf);
        const mid = exists && tierMidFlight(tf);
        const size = exists ? fs.statSync(tf).size : 0;
        lines.push(
          `  ${t}: ${path.basename(tf)} — ${exists ? "ok" : "MISSING"}, ${size}B${mid ? ", MID-FLIGHT" : ""}`,
        );
      }
      ctx.ui.notify(lines.join("\n"), "info");
    },

    observe: async (args, ctx) => {
      // Arg shapes:
      //   (none)            → active project, all tiers
      //   <tier>            → active project, single tier
      //   <base>            → named project, all tiers
      //   <base> <tier>     → named project, single tier
      const tokens = args.trim().split(/\s+/).filter(Boolean);
      let base: string | null = null;
      let tier: Tier | null = null;
      const isTier = (s: string): s is Tier =>
        (TIERS as readonly string[]).includes(s);

      if (tokens.length === 0) {
        base = readActiveProject(ctx);
      } else if (tokens.length === 1) {
        if (isTier(tokens[0])) {
          base = readActiveProject(ctx);
          tier = tokens[0];
        } else {
          base = tokens[0];
        }
      } else {
        base = tokens[0];
        if (!isTier(tokens[1])) {
          ctx.ui.notify(
            `Unknown tier '${tokens[1]}'. Use one of: ${TIERS.join(", ")}.`,
            "warning",
          );
          return;
        }
        tier = tokens[1];
      }

      if (!base) {
        ctx.ui.notify(
          "No project specified and no active project. Use /wp observe <base> [tier].",
          "warning",
        );
        return;
      }
      const m = readManifest(base);
      if (!m) {
        ctx.ui.notify(`No manifest for ${base}.`, "error");
        return;
      }

      const targets: Array<{ tier: Tier; file: string; baseline: number }> = [];
      const pickTiers: Tier[] = tier ? [tier] : [...TIERS];
      for (const t of pickTiers) {
        const f = m.tiers[t].file;
        if (!fs.existsSync(f)) {
          ctx.ui.notify(`Skipping ${t}: file missing (${f}).`, "warning");
          continue;
        }
        targets.push({ tier: t, file: f, baseline: fs.statSync(f).size });
      }
      if (targets.length === 0) {
        ctx.ui.notify("Nothing to observe.", "warning");
        return;
      }

      const timeoutS = 600;
      const pollS = 5;
      ctx.ui.notify(
        `Observing ${base} — tiers: ${targets.map((t) => t.tier).join(", ")}. Timeout ${timeoutS}s. First new reply ends the watch.`,
        "info",
      );

      const start = Date.now();
      while (true) {
        const elapsed = (Date.now() - start) / 1000;
        if (elapsed >= timeoutS) {
          ctx.ui.notify(
            `/wp observe: timed out after ${timeoutS}s with no new reply on ${targets.map((t) => t.tier).join(", ")}.`,
            "info",
          );
          return;
        }
        for (const tgt of targets) {
          try {
            const text = fs.readFileSync(tgt.file, "utf-8");
            const found = findNewReply(text, tgt.baseline);
            if (found) {
              ctx.ui.notify(
                `[${base} · ${tgt.tier}] new reply (${Buffer.byteLength(found.body, "utf-8")}B):\n\n${found.body || "(empty reply)"}`,
                "success",
              );
              return;
            }
          } catch {
            // transient; retry next poll
          }
        }
        const remaining = timeoutS - elapsed;
        const sleep = Math.min(pollS, Math.max(0, remaining));
        if (sleep > 0) {
          await new Promise((r) => setTimeout(r, sleep * 1000));
        }
      }
    },

    help: async (_args, ctx) => {
      const lines = ["/wp subcommands:"];
      for (const s of subSummaries)
        lines.push(`  ${s.name.padEnd(18)} ${s.help}`);
      ctx.ui.notify(lines.join("\n"), "info");
    },
  };

  pi.registerCommand("wp", {
    description: "Watcher Project commands. Try /wp help.",
    handler: async (args, ctx) => {
      const trimmed = args.trim();
      if (!trimmed) return subs.help("", ctx);
      const sp = trimmed.indexOf(" ");
      const sub = (sp === -1 ? trimmed : trimmed.slice(0, sp)).toLowerCase();
      const rest = sp === -1 ? "" : trimmed.slice(sp + 1);
      const fn = subs[sub];
      if (!fn) {
        ctx.ui.notify(
          `Unknown subcommand '${sub}'. Try /wp help.`,
          "warning",
        );
        return;
      }
      await fn(rest, ctx);
    },
    getArgumentCompletions: (prefix) => {
      const sp = prefix.indexOf(" ");
      if (sp === -1) {
        const items = subSummaries.map((s) => {
          const name = s.name.split(" ")[0];
          return { value: name, label: `${s.name}  — ${s.help}` };
        });
        const f = items.filter((i) => i.value.startsWith(prefix));
        return f.length > 0 ? f : null;
      }
      const sub = prefix.slice(0, sp).toLowerCase();
      const rest = prefix.slice(sp + 1);
      if (sub === "switch") {
        const items = listProjects().map((p) => ({
          value: `switch ${p.base}`,
          label: p.base,
        }));
        const f = items.filter((i) =>
          i.value.startsWith(`switch ${rest}`),
        );
        return f.length > 0 ? f : null;
      }
      if (sub === "observe") {
        // First arg: tier shorthand (low|med|hi) OR project base. Second arg (after a space): tier.
        const sp2 = rest.indexOf(" ");
        if (sp2 === -1) {
          const items = [
            ...TIERS.map((t) => ({
              value: `observe ${t}`,
              label: `${t}  (active project, ${t} tier)`,
            })),
            ...listProjects().map((p) => ({
              value: `observe ${p.base}`,
              label: `${p.base}  (all tiers)`,
            })),
          ];
          const f = items.filter((i) => i.value.startsWith(`observe ${rest}`));
          return f.length > 0 ? f : null;
        }
        const baseTok = rest.slice(0, sp2);
        const tierPrefix = rest.slice(sp2 + 1);
        const items = TIERS.map((t) => ({
          value: `observe ${baseTok} ${t}`,
          label: `${baseTok} · ${t}`,
        }));
        const f = items.filter((i) =>
          i.value.startsWith(`observe ${baseTok} ${tierPrefix}`),
        );
        return f.length > 0 ? f : null;
      }
      return null;
    },
  });

  // ──────────────────────────────────────────────
  // Session lifecycle
  // ──────────────────────────────────────────────

  pi.on("session_start", async (_event, ctx) => {
    if (!ctx.hasUI) return;
    const base = readActiveProject(ctx);
    if (base) ctx.ui.setStatus("wp", `wp: ${base}`);
    // Surface congo mode in the status bar if it's been changed away from transparent default.
    const congo = loadAndReconcileCongoState(ctx, pi);
    const congoDesc = congoStatusDesc(congo);
    if (congoDesc) ctx.ui.setStatus("congo", congoDesc);
  });

  // ──────────────────────────────────────────────
  // congo — context-go: trim watcher LLM context per /congo and /mode
  // ──────────────────────────────────────────────

  // Tool-result interceptor: detect cli-wait found:true results, parse
  // for /congo or /mode directives, apply state changes, rewrite the
  // result so the LLM sees a brief sentinel ack.
  pi.on("tool_result", async (event, ctx) => {
    // The file-watching skill calls cli wait via the bash tool; the
    // wp_process tool wraps the same JSON. Cover both.
    if (event.toolName !== "bash" && event.toolName !== "wp_process") return;
    const text = textFromContent(event.content);
    if (!text) return;
    const wait = parseCliWaitResult(text);
    if (!wait) return; // not a cli-wait found:true result
    const directive = parseDirective(wait.instruction);

    const state = loadAndReconcileCongoState(ctx, pi, event.toolCallId);

    if (!directive) {
      // A real instruction — create a new node and advance anchor per mode rules.
      const openerIndex = countOpenersInBranch(ctx, event.toolCallId) + 1;
      const { state: next } = appendOpenerNode(state, openerIndex);
      saveCongoState(pi, next);
      if (ctx.hasUI) {
        const desc = congoStatusDesc(next);
        ctx.ui.setStatus("congo", desc ?? undefined);
      }
      // Attach congo snapshot to details so wp_process's renderResult can
      // surface the active state. Content is unchanged — LLM sees the
      // instruction as before.
      const { pathNodeIds, offPathNodeIds } = congoPathSummary(next);
      return {
        details: {
          ...((event.details as Record<string, unknown> | undefined) ?? {}),
          congoState: next,
          congoTransition: `new opener #${openerIndex}`,
          congoPathNodeIds: pathNodeIds,
          congoOffPathNodeIds: offPathNodeIds,
        },
      };
    }

    // Directive — apply, save, rewrite result as sentinel.
    const currentMax = countOpenersInBranch(ctx, event.toolCallId);
    const result = applyDirective(state, directive, currentMax);
    if (result.changed) saveCongoState(pi, result.next);

    // For /congo list, the placeholder ack must be replaced with the
    // actual list (which needs the message stream).
    const ack =
      directive.kind === "congo-list"
        ? buildCongoList(ctx, result.next)
        : result.ack;

    // Refresh status bar.
    if (ctx.hasUI) {
      const desc = congoStatusDesc(result.next);
      ctx.ui.setStatus("congo", desc ?? undefined);
    }

    const { pathNodeIds, offPathNodeIds } = congoPathSummary(result.next);
    return {
      content: [{ type: "text", text: makeSentinelJson(ack) }],
      details: {
        ...((event.details as Record<string, unknown> | undefined) ?? {}),
        congoState: result.next,
        congoTransition: `directive: ${directive.kind}${result.changed ? " (applied)" : " (no-op)"}`,
        congoPathNodeIds: pathNodeIds,
        congoOffPathNodeIds: offPathNodeIds,
      },
    };
  });

  // Context filter: slice the per-LLM-call message stream per congo state.
  pi.on("context", async (event, ctx) => {
    const state = loadAndReconcileCongoState(ctx, pi);
    const filtered = filterContext(event.messages, state);
    // filterContext returns the original array reference on pass-through.
    if (filtered === event.messages) return;
    return { messages: filtered };
  });

  // Pi TUI surface: /congo and /mode commands. Same syntax as in-file directives.
  pi.registerCommand("congo", {
    description:
      "Context-go: navigate the virtual instruction tree. /congo status | list | N | -K | 0.",
    handler: async (args, ctx) => {
      const trimmed = (args ?? "").trim();
      const body = trimmed === "" ? "/congo" : `/congo ${trimmed}`;
      const directive = parseDirective(body);
      if (!directive) {
        ctx.ui.notify(
          `[congo] unrecognised: '${body}'. Try /congo, /congo 0, /congo 3, /congo -1, /congo status.`,
          "warning",
        );
        return;
      }
      await runDirectiveFromTui(pi, ctx, directive);
    },
    getArgumentCompletions: (prefix: string) => {
      const items = [
        { value: "0", label: "0  — set anchor to ∅ (no history; only current overlay visible)" },
        { value: "1", label: "1  — set anchor to node 1" },
        { value: "3", label: "3  — set anchor to node 3" },
        { value: "-1", label: "-1  — walk anchor up 1 step" },
        { value: "-2", label: "-2  — walk anchor up 2 steps" },
        { value: "list", label: "list  — show numbered list of all segments with previews" },
        { value: "status", label: "status  — show current state" },
      ];
      const f = items.filter((i) => i.value.startsWith(prefix));
      return f.length > 0 ? f : null;
    },
  });

  pi.registerCommand("mode", {
    description: "Watcher context mode. /mode default | /mode freeze | /mode status.",
    handler: async (args, ctx) => {
      const trimmed = (args ?? "").trim();
      const body = trimmed === "" ? "/mode" : `/mode ${trimmed}`;
      const directive = parseDirective(body);
      if (!directive) {
        ctx.ui.notify(
          `[congo] unrecognised: '${body}'. Try /mode default, /mode freeze, /mode status.`,
          "warning",
        );
        return;
      }
      await runDirectiveFromTui(pi, ctx, directive);
    },
    getArgumentCompletions: (prefix: string) => {
      const items = [
        { value: "default", label: "default  — anchor advances with each instruction (linear)" },
        {
          value: "freeze",
          label: "freeze  — anchor fixed; new instructions branch from anchor",
        },
        { value: "status", label: "status  — show current mode" },
      ];
      const f = items.filter((i) => i.value.startsWith(prefix));
      return f.length > 0 ? f : null;
    },
  });
}

// ─── congo helpers (private to wp/index.ts) ──────────────────────────────

async function runDirectiveFromTui(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  directive: Directive,
): Promise<void> {
  // /congo list in TUI: open interactive picker instead of textual notify.
  if (directive.kind === "congo-list" && ctx.hasUI) {
    await openCongoPicker(pi, ctx, congoStatusDesc);
    return;
  }

  const state = loadAndReconcileCongoState(ctx, pi);
  const currentMax = countOpenersInBranch(ctx);
  const result = applyDirective(state, directive, currentMax);
  if (result.changed) saveCongoState(pi, result.next);
  const ack =
    directive.kind === "congo-list"
      ? buildCongoList(ctx, result.next)
      : result.ack;
  if (ctx.hasUI) {
    ctx.ui.notify(ack, "info");
    const desc = congoStatusDesc(result.next);
    ctx.ui.setStatus("congo", desc ?? undefined);
  }
}

/**
 * Load congo state and reconcile it against the current session branch.
 * Backfills missing opener positions as orphan roots; drops and rebuilds
 * on detection of out-of-range node ids. Saves if anything changed.
 * Returns the reconciled state.
 *
 * `pi` is available in the outer closure and is captured here.
 * Call this instead of `loadCongoState` wherever state is needed.
 */
function loadAndReconcileCongoState(
  ctx: ExtensionContext,
  _pi: ExtensionAPI,
  excludeToolCallId?: string, // pass event.toolCallId in tool_result handler
): CongoState {
  const raw = loadCongoState(ctx);
  const count = countOpenersInBranch(ctx, excludeToolCallId);
  const { state, changed } = reconcileWithSession(raw, count);
  if (changed) saveCongoState(_pi, state);
  return state;
}

/**
 * Compute sorted lists of node ids that are on the current anchor path
 * (kept) and those that are off-path (will be filtered from context).
 * Used to enrich the `details` export on tool results so the filtering
 * effect is immediately readable without mental path-walking.
 */
function congoPathSummary(
  state: CongoState,
): { pathNodeIds: number[]; offPathNodeIds: number[] } {
  const pathSet = buildPathSet(state.anchorNodeId, state.nodes);
  const pathNodeIds = state.nodes
    .filter((n) => pathSet.has(n.id))
    .map((n) => n.id)
    .sort((a, b) => a - b);
  const offPathNodeIds = state.nodes
    .filter((n) => !pathSet.has(n.id))
    .map((n) => n.id)
    .sort((a, b) => a - b);
  return { pathNodeIds, offPathNodeIds };
}

/**
 * Build the status bar description for the current congo state.
 * Returns null when the state is transparent (no display needed).
 */
function congoStatusDesc(state: CongoState): string | null {
  if (state.mode === "freeze") {
    const anchor = state.anchorNodeId ?? "∅";
    const branches = state.nodes.filter(n => n.parentId === state.anchorNodeId).length;
    return `congo: freeze (anchor=${anchor}, branches=${branches})`;
  }
  // Default mode: show only if anchor has drifted off the latest node (off-path navigation).
  if (state.nodes.length === 0) return null;
  const latest = getLatestNodeId(state.nodes);
  if (state.anchorNodeId !== latest) {
    return `congo: default (anchor=${state.anchorNodeId ?? "∅"})`;
  }
  return null; // transparent
}

function textFromContent(content: any): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const p of content) {
    if (typeof p === "string") parts.push(p);
    else if (p && typeof p.text === "string") parts.push(p.text);
  }
  return parts.length ? parts.join("\n") : null;
}
