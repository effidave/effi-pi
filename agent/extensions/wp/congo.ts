/**
 * congo — context-go: in-watcher context-window control for the wp extension.
 *
 * See `wp/README.md` for user-facing docs and `PLAN.md` for the design rationale.
 *
 * State machine (schemaVersion 3):
 *   - mode: "default" | "freeze"
 *   - default:   anchor advances with each new opener (linear; transparent to LLM).
 *   - freeze:    anchor is fixed. New openers become siblings of anchor's children.
 *                Each instruction sees only the path from anchor to root + itself.
 *
 * Virtual node tree:
 *   Each cli-wait `found:true` result ("opener") creates a CongoNode with a parentId.
 *   The anchorNodeId pointer determines which ancestor path the LLM sees.
 *   Navigating with /congo N moves the anchor to any node in the tree.
 *
 * Directives:
 *   - /congo N (N >= 0)    set anchorNodeId to node N (0 = null).
 *   - /congo -K (K >= 1)   walk parent chain K steps up from current anchor.
 *   - /congo                report state.
 *   - /congo list           show tree with previews and [off-path] markers.
 *   - /mode <default|freeze|status>   mode control.
 *
 * All public functions are pure (no IO, no events), making them
 * unit-testable and reusable from both the `tool_result` interceptor and
 * the slash command handlers.
 */

import type {
  ExtensionAPI,
  ExtensionContext,
} from "@earendil-works/pi-coding-agent";

// ─── persisted state ─────────────────────────────────────────────────────

export const CONGO_STATE_ENTRY = "wp-congo-state";

export interface CongoNode {
  id: number;             // 1-based, auto-incremented; also = segment index
  parentId: number | null; // null = root node (no prior anchor)
  label?: string;         // future use only; no UX in v3
}

export interface CongoState {
  schemaVersion: 3;
  mode: "default" | "freeze";
  anchorNodeId: number | null; // null = no anchor (freeze-on-first pending, or explicit /congo 0)
  nodes: CongoNode[];
}

export function defaultCongoState(): CongoState {
  return {
    schemaVersion: 3,
    mode: "default",
    anchorNodeId: null,
    nodes: [],
  };
}

/** Latest node id (most recently created). Derived, not stored. */
export function getLatestNodeId(nodes: CongoNode[]): number | null {
  return nodes.length > 0 ? nodes[nodes.length - 1].id : null;
}

/**
 * Build the set of node ids on the path from anchorNodeId to root.
 * Each id in the set corresponds to a segment index that should be visible
 * (i.e., included in the LLM context by filterContext).
 * Returns empty Set when anchorNodeId is null (no anchor).
 */
export function buildPathSet(
  anchorNodeId: number | null,
  nodes: CongoNode[],
): Set<number> {
  const set = new Set<number>();
  if (anchorNodeId === null) return set;
  // Build a quick lookup map id → node.
  const byId = new Map<number, CongoNode>();
  for (const n of nodes) byId.set(n.id, n);
  // Walk parent chain.
  let cur: number | null = anchorNodeId;
  while (cur !== null) {
    set.add(cur);
    const node = byId.get(cur);
    cur = node?.parentId ?? null;
  }
  return set;
}

/**
 * Pure function: append a new opener node to the state and update anchorNodeId
 * per mode rules. Called by the tool_result handler when a cli-wait found:true
 * result arrives.
 *
 * `openerIndex` is the 1-based position of this opener in the session branch
 * (computed by the caller via countOpenersInBranch + 1). Using the session
 * position as node.id ensures node IDs always align with getOpenerPreviews
 * numbering, even when wp is loaded mid-session.
 *
 * Rules (from spec A1 + A4):
 *   - Default mode:               new node attached as child of anchorNodeId; anchor advances.
 *   - Freeze, anchor set:         new node attached as child of anchorNodeId; anchor stays.
 *   - Freeze, anchor=null, nodes.length was 0 before this call ("freeze on first"):
 *                                 new node attached as root; anchor snaps to new node.
 *   - Freeze, anchor=null, nodes non-empty (post /congo 0):
 *                                 new node attached as root (parentId=null); anchor stays null.
 */
export function appendOpenerNode(state: CongoState, openerIndex: number): {
  state: CongoState;
  node: CongoNode;
} {
  const newNode: CongoNode = {
    id: openerIndex,
    parentId: state.anchorNodeId,
  };
  const nodes = [...state.nodes, newNode];

  let anchorNodeId = state.anchorNodeId;
  if (state.mode === "default") {
    anchorNodeId = newNode.id;
  } else {
    // freeze mode
    if (state.anchorNodeId === null && state.nodes.length === 0) {
      // Freeze-on-first: first node ever sets the anchor.
      anchorNodeId = newNode.id;
    }
    // else: anchor stays (freeze mode, anchor already set, or post-/congo 0 multi-root)
  }

  return {
    state: { ...state, nodes, anchorNodeId },
    node: newNode,
  };
}

/** Reconstruct a persisted state object. Unknown/malformed shapes fall back to default. */
function parseStoredState(data: any): CongoState {
  if (data?.schemaVersion !== 3) return defaultCongoState();
  return {
    schemaVersion: 3,
    mode: data.mode === "freeze" ? "freeze" : "default",
    anchorNodeId:
      typeof data.anchorNodeId === "number" ? data.anchorNodeId : null,
    nodes: Array.isArray(data.nodes)
      ? (data.nodes as any[]).map((n: any) => ({
          id: n.id,
          parentId: typeof n.parentId === "number" ? n.parentId : null,
          ...(n.label ? { label: String(n.label) } : {}),
        }))
      : [],
  };
}

/** Walk current branch newest-first for the latest persisted state. */
export function loadCongoState(ctx: ExtensionContext): CongoState {
  const entries = ctx.sessionManager.getBranch();
  for (let i = entries.length - 1; i >= 0; i--) {
    const e: any = entries[i];
    if (e?.type === "custom" && e?.customType === CONGO_STATE_ENTRY) {
      return parseStoredState(e.data);
    }
  }
  return defaultCongoState();
}

export function saveCongoState(pi: ExtensionAPI, state: CongoState): void {
  const pathSet = buildPathSet(state.anchorNodeId, state.nodes);
  const pathNodeIds = state.nodes
    .filter((n) => pathSet.has(n.id))
    .map((n) => n.id)
    .sort((a, b) => a - b);
  const offPathNodeIds = state.nodes
    .filter((n) => !pathSet.has(n.id))
    .map((n) => n.id)
    .sort((a, b) => a - b);
  pi.appendEntry(CONGO_STATE_ENTRY, {
    ...state,
    // Derived fields for readability in session explorer / exports.
    // Not part of CongoState schema — ignored by parseStoredState on load.
    pathNodeIds,
    offPathNodeIds,
  });
}

/**
 * Reconcile congo state against the actual session branch.
 *
 * Two corrections are applied:
 *   1. Out-of-range ids: if any node.id < 1 or node.id > sessionOpenerCount,
 *      the state is from the old buggy code. Discard all nodes and rebuild
 *      positions 1..sessionOpenerCount as orphan roots. Reset anchor to null.
 *      Mode is preserved.
 *   2. Missing positions: for any position i in 1..sessionOpenerCount with no
 *      node where node.id === i, synthesise {id:i, parentId:null}. Sort by id.
 *
 * Returns the (possibly corrected) state and a `changed` flag. When
 * changed=false, returns the original state object by reference (no allocation)
 * so callers can skip a redundant saveCongoState.
 */
export function reconcileWithSession(
  state: CongoState,
  sessionOpenerCount: number,
): { state: CongoState; changed: boolean } {
  if (sessionOpenerCount === 0 && state.nodes.length === 0) {
    return { state, changed: false };
  }

  // 1. Detect out-of-range ids.
  const hasOutOfRange = state.nodes.some(
    (n) => n.id < 1 || n.id > sessionOpenerCount,
  );
  if (hasOutOfRange) {
    // Discard and rebuild from scratch.
    const rebuilt: CongoNode[] = [];
    for (let i = 1; i <= sessionOpenerCount; i++) {
      rebuilt.push({ id: i, parentId: null });
    }
    return {
      state: { ...state, nodes: rebuilt, anchorNodeId: null },
      changed: true,
    };
  }

  // 2. Backfill missing positions.
  const existingIds = new Set(state.nodes.map((n) => n.id));
  const missing: CongoNode[] = [];
  for (let i = 1; i <= sessionOpenerCount; i++) {
    if (!existingIds.has(i)) {
      missing.push({ id: i, parentId: null });
    }
  }
  if (missing.length === 0) {
    return { state, changed: false }; // same reference, no work to do
  }

  const allNodes = [...state.nodes, ...missing].sort((a, b) => a.id - b.id);
  // Anchor remains valid if it pointed at an existing node (still valid after
  // backfill since we only added new ids, didn't remove any).
  return {
    state: { ...state, nodes: allNodes },
    changed: true,
  };
}

// ─── directive grammar ───────────────────────────────────────────────────

export type Directive =
  | { kind: "congo-status" }
  | { kind: "congo-list" }
  | { kind: "congo-set"; target: number }  // /congo N (N >= 0); 0 = set null
  | { kind: "congo-back"; steps: number }  // /congo -K (K >= 1)
  | { kind: "mode-set"; mode: "default" | "freeze" }
  | { kind: "mode-status" };

const DIRECTIVE_RE = /^\/(congo|mode)(?:\s+(-?\d+|\w+))?\s*$/;

/**
 * Parse the FIRST LINE of an instruction body for a directive.
 * Returns null if it isn't one of ours (so normal instructions pass through).
 */
export function parseDirective(body: string): Directive | null {
  const firstLine = (body.split(/\r?\n/, 1)[0] ?? "").trim();
  const m = DIRECTIVE_RE.exec(firstLine);
  if (!m) return null;
  const cmd = m[1];
  const arg = m[2];
  if (cmd === "congo") {
    if (arg === undefined || arg === "status") return { kind: "congo-status" };
    if (arg === "list") return { kind: "congo-list" };
    if (/^-\d+$/.test(arg)) {
      const n = parseInt(arg.slice(1), 10);
      if (n >= 1) return { kind: "congo-back", steps: n };
      return null;
    }
    if (/^\d+$/.test(arg)) {
      return { kind: "congo-set", target: parseInt(arg, 10) };
    }
    return null;
  }
  if (cmd === "mode") {
    if (arg === undefined || arg === "status") return { kind: "mode-status" };
    if (arg === "default" || arg === "freeze") {
      return { kind: "mode-set", mode: arg };
    }
    return null;
  }
  return null;
}

// ─── directive application ───────────────────────────────────────────────

export interface DirectiveResult {
  next: CongoState;
  ack: string;
  changed: boolean;
}

/**
 * Apply a directive to the current state.
 *
 * `currentMaxIdx` is the count of cli-wait found:true tool results seen on
 * this branch BEFORE the directive's own arrival. Used for status reporting only.
 */
export function applyDirective(
  state: CongoState,
  directive: Directive,
  currentMaxIdx: number,
): DirectiveResult {
  switch (directive.kind) {
    case "congo-status":
      return {
        next: state,
        ack: formatStatus(state, currentMaxIdx),
        changed: false,
      };

    case "congo-list":
      return {
        next: state,
        ack: `[congo] list (placeholder — should be replaced by caller)`,
        changed: false,
      };

    case "mode-status":
      return {
        next: state,
        ack: formatModeStatus(state),
        changed: false,
      };

    case "mode-set": {
      const newMode = directive.mode;
      if (newMode === "freeze") {
        // Entering freeze: anchor stays wherever it is. Mode bit flips.
        const next: CongoState = { ...state, mode: "freeze" };
        const changed = state.mode !== "freeze";
        return {
          next,
          ack: changed
            ? `[congo] mode=freeze. Anchor locked at ${state.anchorNodeId === null ? "∅ (no nodes yet — freeze-on-first active)" : `node ${state.anchorNodeId}`}.`
            : `[congo] already in mode=freeze.`,
          changed,
        };
      }
      // Entering default: snap anchor to latestNodeId.
      const latest = getLatestNodeId(state.nodes);
      const next: CongoState = { ...state, mode: "default", anchorNodeId: latest };
      const changed = state.mode !== "default" || state.anchorNodeId !== latest;
      return {
        next,
        ack: changed
          ? `[congo] mode=default. Anchor advanced to ${latest === null ? "∅ (no nodes yet)" : `node ${latest}`}.`
          : `[congo] already in mode=default.`,
        changed,
      };
    }

    case "congo-set": {
      const N = directive.target;
      const newAnchor = N === 0 ? null : N;
      // Validate: if N > 0, node must exist.
      if (newAnchor !== null && !state.nodes.some(n => n.id === newAnchor)) {
        return {
          next: state,
          ack: `[congo] node ${N} not found. Use /congo list to see valid node ids.`,
          changed: false,
        };
      }
      const next: CongoState = { ...state, anchorNodeId: newAnchor };
      const changed = state.anchorNodeId !== newAnchor;
      return {
        next,
        ack: changed
          ? `[congo] anchor set to ${newAnchor === null ? "∅ (no history — overlay only)" : `node ${newAnchor}`}.`
          : `[congo] anchor already at ${newAnchor === null ? "∅" : `node ${newAnchor}`}.`,
        changed,
      };
    }

    case "congo-back": {
      const K = directive.steps;
      if (state.anchorNodeId === null) {
        return {
          next: state,
          ack: `[congo] already at root (anchor=∅). Cannot go up further.`,
          changed: false,
        };
      }
      // Walk parent chain K steps.
      const byId = new Map(state.nodes.map(n => [n.id, n]));
      let cur: number | null = state.anchorNodeId;
      let walked = 0;
      while (walked < K && cur !== null) {
        const node = byId.get(cur);
        cur = node?.parentId ?? null;
        walked++;
      }
      const newAnchor = cur; // null if we hit the root before K steps
      const next: CongoState = { ...state, anchorNodeId: newAnchor };
      const changed = state.anchorNodeId !== newAnchor;
      return {
        next,
        ack: changed
          ? `[congo] anchor walked up ${walked} step(s) to ${newAnchor === null ? "∅ (root)" : `node ${newAnchor}`}.`
          : `[congo] already at root.`,
        changed,
      };
    }
  }
}

function formatStatus(state: CongoState, currentMaxIdx: number): string {
  const anchor = state.anchorNodeId === null ? "∅" : `node ${state.anchorNodeId}`;
  return `[congo] mode=${state.mode} anchor=${anchor} nodes=${state.nodes.length} currentMaxIdx=${currentMaxIdx}`;
}

function formatModeStatus(state: CongoState): string {
  return `[congo] mode=${state.mode} (anchor=${state.anchorNodeId === null ? "∅" : state.anchorNodeId})`;
}

// ─── cli-wait JSON detection ─────────────────────────────────────────────

const CLI_WAIT_FOUND_RE = /"found"\s*:\s*true/;

/**
 * Returns the parsed { found:true, instruction } if `text` is a cli-wait
 * JSON dump indicating an instruction arrived, otherwise null.
 */
export function parseCliWaitResult(
  text: string,
): { found: true; instruction: string } | null {
  if (!CLI_WAIT_FOUND_RE.test(text)) return null;
  try {
    const obj = JSON.parse(text);
    if (obj && obj.found === true && typeof obj.instruction === "string") {
      return { found: true, instruction: obj.instruction };
    }
  } catch {
    // fall through to substring extraction
  }
  const start = text.indexOf("{");
  const end = text.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  try {
    const obj = JSON.parse(text.slice(start, end + 1));
    if (obj && obj.found === true && typeof obj.instruction === "string") {
      return { found: true, instruction: obj.instruction };
    }
  } catch {}
  return null;
}

/** JSON the LLM sees when an opener is sanitised (defensive anchor sweep). */
export function makeSilentLoopJson(): string {
  return JSON.stringify(
    { success: true, found: false, continue: true, silent_loop: true },
    null,
    2,
  );
}

/** JSON the LLM sees in place of a directive's own cli-wait result. */
export function makeSentinelJson(ack: string): string {
  return JSON.stringify(
    {
      success: true,
      found: false,
      continue: true,
      silent_loop: true,
      _meta: { intercepted_by: "congo", ack },
    },
    null,
    2,
  );
}

// ─── current-max-idx counter (branch walk) ───────────────────────────────

/**
 * Count of cli-wait found:true tool results in the current branch,
 * optionally excluding a given toolCallId.
 */
export function countOpenersInBranch(
  ctx: ExtensionContext,
  excludeToolCallId?: string,
): number {
  const entries = ctx.sessionManager.getBranch();
  let count = 0;
  for (const e of entries) {
    if ((e as any)?.type !== "message") continue;
    const m: any = (e as any).message;
    if (m?.role !== "toolResult") continue;
    const id = m.toolCallId ?? m.tool_use_id ?? null;
    if (excludeToolCallId && id === excludeToolCallId) continue;
    if (toolResultIsCliWaitOpener(m)) count++;
  }
  return count;
}

function toolResultIsCliWaitOpener(m: any): boolean {
  const text = textOfMessageContent(m?.content);
  if (!text) return false;
  return parseCliWaitResult(text) !== null;
}

/**
 * Extract instruction preview text for each opener on the current branch.
 * Returns a Map<nodeId, instructionText> where nodeId (1-based) maps to the
 * instruction string from the corresponding cli-wait found:true result.
 *
 * This is the single source of truth for previews — used by both
 * buildCongoList (textual) and the TUI picker, so both show identical text.
 */
export function getOpenerPreviews(
  ctx: ExtensionContext,
  maxLen: number = 60,
): Map<number, string> {
  const entries = ctx.sessionManager.getBranch();
  const previews = new Map<number, string>();
  let idx = 0;
  for (const e of entries) {
    if ((e as any)?.type !== "message") continue;
    const m: any = (e as any).message;
    if (m?.role !== "toolResult") continue;
    const text = textOfMessageContent(m?.content);
    if (!text) continue;
    const wait = parseCliWaitResult(text);
    if (!wait) continue;
    idx++;
    const instr = wait.instruction.replace(/\s+/g, " ").trim();
    previews.set(idx, instr.length > maxLen ? instr.slice(0, maxLen - 1) + "…" : instr);
  }
  return previews;
}

/**
 * Build a tree-shaped listing of all opener instructions on the current
 * branch with instruction previews. Used by the `/congo list` directive.
 */
export function buildCongoList(
  ctx: ExtensionContext,
  state: CongoState,
  maxLen: number = 60,
): string {
  const previews = getOpenerPreviews(ctx, maxLen);

  if (previews.size === 0) return `[congo] list: (no instructions yet)`;

  const currentMaxIdx = previews.size;
  const pathSet = buildPathSet(state.anchorNodeId, state.nodes);
  const previewOf = (id: number): string => previews.get(id) ?? "(unknown)";

  // Build children lookup from state.nodes.
  const childrenOf = new Map<number | null, CongoNode[]>();
  for (const node of state.nodes) {
    const pk = node.parentId;
    if (!childrenOf.has(pk)) childrenOf.set(pk, []);
    childrenOf.get(pk)!.push(node);
  }

  // Determine if a node is visible.
  const statusOf = (id: number): string => {
    if (id === currentMaxIdx) return " [current]";
    if (id === state.anchorNodeId) return " [ANCHOR]";
    if (!pathSet.has(id)) return " [off-path]";
    return "";
  };

  // DFS renderer.
  const lines: string[] = [];
  function renderNode(node: CongoNode, prefix: string, isLast: boolean): void {
    const connector = isLast ? "└─ " : "├─ ";
    const anchorMarker = node.id === state.anchorNodeId ? " [ANCHOR]" : "";
    const preview = previewOf(node.id);
    const status = node.id === currentMaxIdx
      ? " [current]"
      : node.id === state.anchorNodeId
        ? ""  // ANCHOR marker already in anchorMarker
        : !pathSet.has(node.id)
          ? " [off-path]"
          : "";
    lines.push(`${prefix}${connector}${node.id}: "${preview}"${anchorMarker}${status}`);
    const children = childrenOf.get(node.id) ?? [];
    const childPrefix = prefix + (isLast ? "   " : "│  ");
    children.forEach((child, i) => renderNode(child, childPrefix, i === children.length - 1));
  }

  // Roots = nodes with parentId=null.
  const roots = childrenOf.get(null) ?? [];

  const header = `[congo] virtual tree (${state.nodes.length} node(s), anchor=${state.anchorNodeId ?? "∅"}, mode=${state.mode}):`;
  lines.push(header);

  if (roots.length === 0) {
    lines.push("  (no nodes yet)");
  } else {
    roots.forEach((root, i) => renderNode(root, "  ", i === roots.length - 1));
  }

  return lines.join("\n");
}

function textOfMessageContent(content: any): string | null {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return null;
  const parts: string[] = [];
  for (const p of content) {
    if (typeof p === "string") parts.push(p);
    else if (p && typeof p.text === "string") parts.push(p.text);
  }
  return parts.length ? parts.join("\n") : null;
}

// ─── picker data types ─────────────────────────────────────────────────
// (shared with congo-picker.ts TUI overlay; pure, no pi dependencies)

export interface PickerItem {
  nodeId: number;
  /** Tree-drawing prefix (plain text, no ANSI). */
  treePrefix: string;
  /** Instruction preview (plain text, truncated). */
  preview: string;
  isAnchor: boolean;
  isCurrent: boolean;
  isOffPath: boolean;
}

/**
 * Build a flat DFS-ordered list of PickerItems from the congo state.
 * Pure: takes state + previews map, no IO.
 * Used by both buildCongoList (textual) and the TUI picker overlay.
 */
export function buildPickerItems(
  state: CongoState,
  openerPreviews: Map<number, string>,
): PickerItem[] {
  if (state.nodes.length === 0) return [];

  const pathSet = buildPathSet(state.anchorNodeId, state.nodes);
  const currentMaxIdx = state.nodes.length;

  const childrenOf = new Map<number | null, CongoNode[]>();
  for (const node of state.nodes) {
    const pk = node.parentId;
    if (!childrenOf.has(pk)) childrenOf.set(pk, []);
    childrenOf.get(pk)!.push(node);
  }

  const items: PickerItem[] = [];

  function dfs(node: CongoNode, prefix: string, isLast: boolean): void {
    const connector = isLast ? "└─ " : "├─ ";
    const treePrefix = prefix + connector;
    const preview = openerPreviews.get(node.id) ?? "(unknown)";
    const isAnchor = node.id === state.anchorNodeId;
    const isCurrent = node.id === currentMaxIdx;
    const isOffPath = !pathSet.has(node.id) && !isCurrent;
    items.push({ nodeId: node.id, treePrefix, preview, isAnchor, isCurrent, isOffPath });
    const children = childrenOf.get(node.id) ?? [];
    const childPrefix = prefix + (isLast ? "   " : "│  ");
    children.forEach((child, i) => dfs(child, childPrefix, i === children.length - 1));
  }

  const roots = childrenOf.get(null) ?? [];
  roots.forEach((root, i) => dfs(root, "", i === roots.length - 1));
  return items;
}

/** Format a PickerItem into a SelectList label string (plain text, no ANSI). */
export function formatPickerLabel(item: PickerItem): string {
  const markers: string[] = [];
  if (item.isAnchor) markers.push("[ANCHOR]");
  if (item.isCurrent) markers.push("[current]");
  if (item.isOffPath) markers.push("[off-path]");
  const markerStr = markers.length > 0 ? " " + markers.join(" ") : "";
  return `${item.treePrefix}${item.nodeId}: "${item.preview}"${markerStr}`;
}

// ─── context filter ──────────────────────────────────────────────────────

type Msg = any;

/**
 * Slice messages per congo state. Returns original array (by reference) for
 * pass-through cases; never mutates input.
 *
 * Pass-through: nodes.length === 0 OR anchorNodeId === latestNodeId.
 *
 * Filter rules:
 *   - Build pathSet: ancestor chain from anchorNodeId to root.
 *   - Keep segment i if: i ∈ pathSet OR i === N (current overlay).
 *   - Always keep anchor block (messages before first opener).
 *   - Orphan tool-result safety pass: drop toolResults whose paired
 *     tool_use assistant entry was excluded.
 *   - Defensive anchor sanitation: rewrite found:true results in anchor
 *     block to silent_loop shape.
 */
export function filterContext(messages: Msg[], state: CongoState): Msg[] {
  // No tree state yet — pass-through.
  if (state.nodes.length === 0) return messages;

  // Find openers.
  const openerIdxs: number[] = [];
  for (let i = 0; i < messages.length; i++) {
    const m = messages[i];
    if (m?.role === "toolResult" && toolResultIsCliWaitOpener(m)) {
      openerIdxs.push(i);
    }
  }
  const N = openerIdxs.length;
  // No openers found yet — nothing to filter.
  if (N === 0) return messages;

  const pathSet = buildPathSet(state.anchorNodeId, state.nodes);

  // Map segIdx (1-based position in event.messages' openerIdxs) to node.id.
  //
  // state.nodes is sorted by id (post-reconcile) and node.id was assigned as
  // the opener's 1-based position in the session branch at the time it arrived.
  // In an uncompacted session the visible openers and state.nodes line up 1:1,
  // so segIdx === node.id. After compaction the *earliest* openers are dropped
  // from the message stream while state.nodes keeps the full history, so we
  // tail-align: the last N entries of state.nodes correspond to the N visible
  // openers in event.messages.
  const nodeOffset = Math.max(0, state.nodes.length - N);
  const segToNodeId = (segIdx: number): number => {
    const node = state.nodes[nodeOffset + segIdx - 1];
    return node ? node.id : segIdx; // fall back to segIdx if state is somehow short
  };

  // Decide which segments to keep. Segment i (1-based) maps to openerIdxs[i-1].
  const isKept = (segIdx: number): boolean => {
    if (segIdx === N) return true; // current overlay always kept
    return pathSet.has(segToNodeId(segIdx));
  };

  // Segment boundary helpers.
  const segStart = (i: number): number => {
    const idx = openerIdxs[i];
    if (idx > 0 && messages[idx - 1]?.role === "assistant") return idx - 1;
    return idx;
  };
  const segEndExclusive = (i: number): number => {
    return i + 1 < N ? segStart(i + 1) : messages.length;
  };

  const kept: Msg[] = [];
  // Anchor block.
  for (let i = 0; i < segStart(0); i++) kept.push(messages[i]);
  // Kept segments.
  for (let i = 0; i < N; i++) {
    if (!isKept(i + 1)) continue;
    const start = segStart(i);
    const end = segEndExclusive(i);
    for (let j = start; j < end; j++) kept.push(messages[j]);
  }

  // Defensive anchor sanitation.
  for (let i = 0; i < segStart(0) && i < kept.length; i++) {
    const m = kept[i];
    if (m?.role === "toolResult" && toolResultIsCliWaitOpener(m)) {
      kept[i] = sanitizeOpener(m);
    }
  }

  // Orphan tool-result safety pass.
  const toolUseIds = new Set<string>();
  for (const m of kept) {
    if (m?.role !== "assistant") continue;
    const content = m.content;
    if (!Array.isArray(content)) continue;
    for (const part of content) {
      const t = part?.type;
      if (
        (t === "toolCall" || t === "tool_use") &&
        typeof part.id === "string"
      ) {
        toolUseIds.add(part.id);
      }
    }
  }
  const safe: Msg[] = [];
  for (const m of kept) {
    if (m?.role === "toolResult") {
      const id = (m as any).toolCallId ?? (m as any).tool_use_id ?? null;
      if (id && !toolUseIds.has(id)) continue;
    }
    safe.push(m);
  }

  // If nothing was actually removed (linear chain, all on path), return the
  // original array for reference equality so callers can detect a no-op.
  if (safe.length === messages.length && safe.every((m, i) => m === messages[i])) {
    return messages;
  }
  return safe;
}

function sanitizeOpener(m: any): any {
  const safeJson = makeSilentLoopJson();
  const newContent = Array.isArray(m.content)
    ? m.content.map((part: any) => {
        if (typeof part === "string") return safeJson;
        if (part && typeof part === "object" && "text" in part) {
          return { ...part, text: safeJson };
        }
        return part;
      })
    : m.content;
  return { ...m, content: newContent };
}
