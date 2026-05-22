/**
 * turn-scorer — per-turn harness quality scorer for pi.
 *
 * Hooks into `turn_end` after each LLM response. Runs lightweight
 * detection rules (no LLM calls, no disk reads):
 *   1. stop-reason-error  — turn aborted with stopReason="error"
 *   2. tool-failure       — one or more toolResults returned isError=true
 *   3. loop-repeat        — current turn made the same tool calls as the previous turn
 *
 * When a turn is flagged, the extension:
 *   - Writes a structured flag file to ~/.pi/agent/harness-notes/flagged-turns/
 *   - Updates the footer status chip ("scorer: N flagged")
 *   - Sends a notification for severity="high" events
 *
 * Controlled by the --score-turns flag (default: true).
 * Pass --no-score-turns to disable for a specific pi invocation.
 *
 * Flag files are consumed by the consolidate-harness role (UC1a) on the next batch run.
 *
 * @see ~/.pi/agent/scripts/harness-notes/README.md
 * @see extensions.md §"turn_start / turn_end"
 * @see extensions.md §"registerFlag"
 * @version 0.1.1
 */

import * as fsp from "node:fs/promises";
import * as path from "node:path";
import type { ExtensionAPI, TurnEndEvent } from "@earendil-works/pi-coding-agent";
import type { AssistantMessage, ToolCall } from "@earendil-works/pi-ai";

// ── Constants ─────────────────────────────────────────────────────────────────

const FLAGGED_TURNS_DIR = path.join(
  process.env["USERPROFILE"] ?? process.env["HOME"] ?? "~",
  ".pi",
  "agent",
  "harness-notes",
  "flagged-turns",
);

const CONSUMED_DIR = path.join(FLAGGED_TURNS_DIR, "consumed");

// ── Types ─────────────────────────────────────────────────────────────────────

// FYI: The signal kinds currently detected by default. These are the harness
// elements within the detection system. See individual detection rules below
// for per-signal DAL labels and evidence links.
type SignalKind = "stop-reason-error" | "tool-failure" | "loop-repeat";

interface TurnSignal {
  kind: SignalKind;
  severity: "low" | "medium" | "high";
  count?: number; // for tool-failure
  detail?: string; // short description
}

interface SessionState {
  sessionId: string;
  lastTurnCallSig: string | null; // JSON of last turn's tool calls
  flagCounts: Map<SignalKind, number>; // escalation counters
  totalFlagged: number;
  disabled: boolean;
}

// ── Module-level state ────────────────────────────────────────────────────────

let state: SessionState = {
  sessionId: "unknown",
  lastTurnCallSig: null,
  flagCounts: new Map(),
  totalFlagged: 0,
  disabled: false,
};

// Re-entrancy guard
let activelyProcessingTurn: number | null = null;

// ── Helpers ───────────────────────────────────────────────────────────────────

function normalizeSeverity(
  base: "low" | "medium" | "high",
  count: number,
): "low" | "medium" | "high" {
  if (count === 1) return base;
  if (count === 2) return base === "low" ? "medium" : base;
  return "high"; // 3+ escalates to high
}

function buildCallSignature(toolCalls: Array<{ name: string; args: unknown }>): string {
  return JSON.stringify(toolCalls.map((c) => ({ name: c.name, args: c.args })));
}

function deriveSessionId(sessionFile: string | undefined | null): string {
  if (sessionFile) {
    return path.basename(sessionFile, ".jsonl");
  }
  // Fallback for --no-session mode
  const startIso = new Date().toISOString().replace(/[:.]/g, "-");
  return `pid-${process.pid}-${startIso}`;
}

function isoTimestamp(): string {
  return new Date().toISOString();
}

function severityToInt(s: "low" | "medium" | "high"): number {
  return s === "high" ? 2 : s === "medium" ? 1 : 0;
}

function maxSeverity(signals: TurnSignal[]): "low" | "medium" | "high" {
  let max: "low" | "medium" | "high" = "low";
  for (const s of signals) {
    if (severityToInt(s.severity) > severityToInt(max)) max = s.severity;
  }
  return max;
}

/** Narrow AgentMessage to AssistantMessage by checking the role field. */
function isAssistantMessage(msg: TurnEndEvent["message"]): msg is AssistantMessage {
  return msg.role === "assistant";
}

// ── Flag file writer ──────────────────────────────────────────────────────────

async function writeFlagFile(
  turnIndex: number,
  signals: TurnSignal[],
  overallSeverity: "low" | "medium" | "high",
  toolCallNames: string[],
  stopReason: string | undefined,
): Promise<void> {
  const timestamp = isoTimestamp();
  const safeSid = state.sessionId.replace(/[^a-zA-Z0-9_-]/g, "-").slice(0, 60);
  const filename = `${safeSid}-turn-${turnIndex}.md`;
  const filePath = path.join(FLAGGED_TURNS_DIR, filename);

  const signalYaml = signals
    .map((s) => {
      const countLine = s.count !== undefined ? `\n    count: ${s.count}` : "";
      const detailLine = s.detail ? `\n    detail: "${s.detail.replace(/"/g, '\\"')}"` : "";
      return `  - kind: ${s.kind}\n    severity: ${s.severity}${countLine}${detailLine}`;
    })
    .join("\n");

  const body = `Turn ${turnIndex} flagged.
Tool calls this turn: ${toolCallNames.length > 0 ? toolCallNames.join(", ") : "(none)"}.${
  stopReason ? `\nStop reason: ${stopReason}.` : ""
}
Signals: ${signals.map((s) => `${s.kind}(${s.severity})`).join(", ")}.`;

  const content = `---
schemaVersion: 1
sessionId: ${state.sessionId}
turnIndex: ${turnIndex}
timestamp: ${timestamp}
severity: ${overallSeverity}
signals:
${signalYaml}
---

${body}
`;

  await fsp.writeFile(filePath, content, "utf-8");
}

// ── Detection rules ───────────────────────────────────────────────────────────

function detectSignals(
  event: TurnEndEvent,
  previousCallSig: string | null,
): { signals: TurnSignal[]; currentCallSig: string; toolCallNames: string[]; stopReason?: string } {
  const signals: TurnSignal[] = [];

  // Narrow event.message to AssistantMessage to access stopReason and typed content.
  // turn_end always fires after an assistant turn, so message.role === "assistant".
  const assistantMsg = isAssistantMessage(event.message) ? event.message : null;

  // ── Rule 1: stop-reason-error ───────────────────────────────────────────────
  // FYI: Surfaces turns where the LLM provider returned stopReason="error"
  // (e.g. connection failures, 403s from the Copilot API). These are visible
  // in the session log but not surfaced elsewhere in the UI beyond the raw JSONL.
  // Evidence: C:/Users/DavidSant/.pi/agent/sessions/--C--Users-DavidSant--/2026-05-19T06-57-45-597Z_019e3f06-b87d-72ba-b9c1-083c45f377ff.jsonl:199
  // (three consecutive stopReason=error turns from a 403 Copilot auth failure)
  if (assistantMsg?.stopReason === "error") {
    signals.push({ kind: "stop-reason-error", severity: "high", detail: "stopReason=error" });
  }

  // ── Rule 2: tool-failure ────────────────────────────────────────────────────
  // FYI: Surfaces turns where one or more tool calls returned isError=true.
  // Tool errors are common (bash syntax errors, path issues, etc.) and are
  // already visible in the session log. This flag aggregates them so David
  // can see them in the status chip without grepping through JSONL.
  // Evidence: C:/Users/DavidSant/.pi/agent/sessions/--C--Users-DavidSant--/2026-05-14T17-04-18-326Z_019e2772-3b95-751b-847b-0da75afe7d02.jsonl:40
  // (bash tool returned isError=true: unexpected EOF while looking for matching quote)
  const errorResults = event.toolResults.filter((r) => r.isError === true);
  if (errorResults.length > 0) {
    const count = errorResults.length;
    const severity: "low" | "medium" | "high" = count >= 3 ? "high" : "medium";
    signals.push({ kind: "tool-failure", severity, count, detail: `${count} tool errors` });
  }

  // Extract typed tool calls from AssistantMessage.content (ToolCall[])
  const toolCalls: ToolCall[] = assistantMsg
    ? assistantMsg.content.filter((b): b is ToolCall => b.type === "toolCall")
    : [];

  const currentCallSig =
    toolCalls.length > 0
      ? buildCallSignature(toolCalls.map((c) => ({ name: c.name, args: c.arguments })))
      : "";

  const toolCallNames = toolCalls.map((c) => c.name);

  // ── Rule 3: loop-repeat ─────────────────────────────────────────────────────
  // FYI: Surfaces turns where the agent made identical tool calls to the
  // previous turn. This is a known failure mode where the agent gets stuck
  // retrying the same failing call without adapting (e.g. effi_watch.cli wait
  // repeated ~20 times with the same arguments after a timeout).
  // Evidence: C:/Users/DavidSant/.pi/agent/sessions/--C--Users-DavidSant--/2026-05-14T17-04-18-326Z_019e2772-3b95-751b-847b-0da75afe7d02.jsonl:31
  // (same effi_watch.cli wait bash call repeated at lines 31, 33, 35, 37, ... 84)
  if (toolCalls.length > 0 && previousCallSig && previousCallSig === currentCallSig) {
    signals.push({ kind: "loop-repeat", severity: "medium", detail: "identical tool calls as previous turn" });
  }

  return {
    signals,
    currentCallSig,
    toolCallNames,
    stopReason: assistantMsg?.stopReason,
  };
}

// ── Extension entry point ─────────────────────────────────────────────────────

export default function (pi: ExtensionAPI) {
  // ── --score-turns flag ──────────────────────────────────────────────────────
  // FYI: Registers a CLI flag so the user can disable the scorer for a specific
  // invocation (e.g. consolidation runs where flagging is irrelevant). Default
  // is enabled (true). Pass --no-score-turns to suppress all scoring activity.
  pi.registerFlag("score-turns", {
    description: "Enable per-turn harness quality scoring (default: on). Pass --no-score-turns to disable.",
    type: "boolean",
    default: true,
  });

  // ── session_start ── reset per-session state ───────────────────────────────
  // FYI: Resets per-session counters and derives the session ID from the
  // session file path. Also pre-flights the flagged-turns/ directory so that
  // any write errors are surfaced at session start rather than silently at
  // turn_end. If the directory is not writable the scorer disables itself for
  // this session and notifies the user.
  pi.on("session_start", async (_event, ctx) => {
    const flagVal = pi.getFlag("score-turns");
    const enabled = flagVal !== false && flagVal !== "false" && flagVal !== 0;
    if (!enabled) {
      state = { ...state, disabled: true };
      return;
    }

    // Derive session ID
    const sessionFile = ctx.sessionManager.getSessionFile?.();
    const sessionId = deriveSessionId(sessionFile);

    // Pre-flight: ensure flagged-turns/ is writable
    let disabled = false;
    try {
      await fsp.mkdir(FLAGGED_TURNS_DIR, { recursive: true });
      await fsp.mkdir(CONSUMED_DIR, { recursive: true });
      // Write-test
      const testPath = path.join(FLAGGED_TURNS_DIR, `.write-test-${Date.now()}`);
      await fsp.writeFile(testPath, "ok");
      await fsp.unlink(testPath);
    } catch (e) {
      disabled = true;
      if (ctx.hasUI) {
        ctx.ui.notify(
          `turn-scorer disabled: cannot write to ${FLAGGED_TURNS_DIR}: ${String(e)}`,
          "error",
        );
      }
    }

    // Reset state for this session
    state = {
      sessionId,
      lastTurnCallSig: null,
      flagCounts: new Map(),
      totalFlagged: 0,
      disabled,
    };

    // FYI: Shows "scorer: ready" in the footer status chip so David knows the
    // scorer initialised successfully for this session.
    if (!disabled && ctx.hasUI) {
      ctx.ui.setStatus("turn-scorer", ctx.ui.theme.fg("dim", "scorer: ready"));
    }
  });

  // ── turn_end ── main detection and flagging loop ───────────────────────────
  // FYI: After each assistant turn completes, runs the detection rules and
  // writes a flag file if any signals are present. Updates the footer chip
  // to show the running count of flagged turns for this session. Sends a
  // notification when a high-severity signal is detected, so David can see
  // it without checking the chip.
  pi.on("turn_end", async (event, ctx) => {
    if (state.disabled) return;
    const fv = pi.getFlag("score-turns");
    if (fv === false || fv === "false" || fv === 0) return;

    // Re-entrancy guard (defensive — fs writes are async so guard anyway)
    if (activelyProcessingTurn === event.turnIndex) return;
    activelyProcessingTurn = event.turnIndex;

    try {
      const { signals, currentCallSig, toolCallNames, stopReason } = detectSignals(
        event,
        state.lastTurnCallSig,
      );

      // Update lastTurnCallSig regardless of whether flagged
      state.lastTurnCallSig = currentCallSig || null;

      if (signals.length === 0) return;

      // Escalate severities using per-session counters
      const escalated: TurnSignal[] = signals.map((s) => {
        const prev = state.flagCounts.get(s.kind) ?? 0;
        const next = prev + 1;
        state.flagCounts.set(s.kind, next);
        return { ...s, severity: normalizeSeverity(s.severity, next) };
      });

      const overallSeverity = maxSeverity(escalated);
      state.totalFlagged++;

      // Write flag file.
      // Note: ctx.signal is available in turn_end per the pi docs, but fsp.writeFile
      // does not accept an AbortSignal. The write is small and fast; the turn_end
      // handler will complete even if the user presses Esc after the turn finishes.
      await writeFlagFile(
        event.turnIndex,
        escalated,
        overallSeverity,
        toolCallNames,
        stopReason,
      );

      // FYI: Updates the footer chip so David can see the running flagged-turn
      // count at a glance, coloured by severity.
      if (ctx.hasUI) {
        const theme = ctx.ui.theme;
        const chip =
          overallSeverity === "high"
            ? theme.fg("error", `scorer: ${state.totalFlagged} flagged`)
            : theme.fg("warning", `scorer: ${state.totalFlagged} flagged`);
        ctx.ui.setStatus("turn-scorer", chip);
      }

      // FYI: Sends a notification when a high-severity signal is detected, so
      // the flag is visible immediately without checking the footer.
      if (overallSeverity === "high" && ctx.hasUI) {
        const kinds = escalated.filter((s) => s.severity === "high").map((s) => s.kind).join(", ");
        ctx.ui.notify(`Turn ${event.turnIndex} flagged [high]: ${kinds}`, "warning");
      }
    } finally {
      activelyProcessingTurn = null;
    }
  });

  // ── session_shutdown ── clear status chip ──────────────────────────────────
  // FYI: Clears the turn-scorer status chip when the session ends, so the
  // footer does not show stale state from a previous session.
  pi.on("session_shutdown", async (_event, ctx) => {
    if (ctx.hasUI) {
      ctx.ui.setStatus("turn-scorer", undefined);
    }
  });
}
