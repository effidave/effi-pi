/**
 * Unit tests for the pure exports of `congo.ts` (v3 — tree-native virtual context).
 *
 * Run from the wp/ directory:
 *
 *   node --test --experimental-strip-types __tests__/congo.test.ts
 *
 * No test framework dependency — uses the Node 18+ built-in `node:test`.
 */

import test from "node:test";
import assert from "node:assert/strict";

import {
  appendOpenerNode,
  applyDirective,
  buildCongoList,
  buildPathSet,
  buildPickerItems,
  defaultCongoState,
  filterContext,
  formatPickerLabel,
  getLatestNodeId,
  makeSentinelJson,
  makeSilentLoopJson,
  parseCliWaitResult,
  parseDirective,
  reconcileWithSession,
  type CongoNode,
  type CongoState,
} from "../congo.ts";

// ─── helpers ────────────────────────────────────────────────────────────

/** Build a CongoState with a linear chain of N nodes (default mode). */
function linearState(n: number, mode: "default" | "freeze" = "default"): CongoState {
  const nodes: CongoNode[] = [];
  for (let i = 1; i <= n; i++) {
    nodes.push({ id: i, parentId: i === 1 ? null : i - 1 });
  }
  return {
    schemaVersion: 3,
    mode,
    anchorNodeId: n > 0 ? n : null,
    nodes,
  };
}

/** Build a minimal tool_result message for a cli-wait found:true result. */
function openerMsg(instruction: string, toolCallId = "tc1"): any {
  return {
    role: "toolResult",
    toolCallId,
    toolName: "wp_process",
    content: [{ type: "text", text: JSON.stringify({ success: true, found: true, instruction }) }],
    isError: false,
    timestamp: Date.now(),
  };
}

/** Build a silent-loop tool_result (found:false). */
function silentMsg(toolCallId = "tc0"): any {
  return {
    role: "toolResult",
    toolCallId,
    toolName: "wp_process",
    content: [{ type: "text", text: JSON.stringify({ success: true, found: false, continue: true }) }],
    isError: false,
    timestamp: Date.now(),
  };
}

/** Build a minimal assistant message with a single tool call. */
function assistantMsg(toolCallId: string): any {
  return {
    role: "assistant",
    content: [{ type: "toolCall", id: toolCallId, name: "wp_process", arguments: {} }],
    api: "anthropic",
    provider: "anthropic",
    model: "claude-sonnet-4-6",
    usage: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } },
    stopReason: "toolUse",
    timestamp: Date.now(),
  };
}

/** Assert no orphaned tool results (every toolResult has a matching toolCallId in an assistant message). */
function assertNoOrphans(messages: any[]): void {
  const useIds = new Set<string>();
  for (const m of messages) {
    if (m?.role !== "assistant") continue;
    for (const p of (m.content ?? [])) {
      const t = p?.type;
      if ((t === "toolCall" || t === "tool_use") && typeof p.id === "string") {
        useIds.add(p.id);
      }
    }
  }
  for (const m of messages) {
    if (m?.role !== "toolResult") continue;
    const id = m.toolCallId ?? m.tool_use_id ?? null;
    if (id) assert.ok(useIds.has(id), `Orphaned toolResult with id=${id}`);
  }
}

// ─── defaultCongoState ────────────────────────────────────────────────────

test("defaultCongoState: v3 schema, default mode, null anchor, empty nodes", () => {
  const s = defaultCongoState();
  assert.equal(s.schemaVersion, 3);
  assert.equal(s.mode, "default");
  assert.equal(s.anchorNodeId, null);
  assert.deepEqual(s.nodes, []);
});

// ─── getLatestNodeId ─────────────────────────────────────────────────────

test("getLatestNodeId: empty nodes → null", () => {
  assert.equal(getLatestNodeId([]), null);
});

test("getLatestNodeId: non-empty → last id", () => {
  assert.equal(getLatestNodeId([{ id: 1, parentId: null }, { id: 2, parentId: 1 }, { id: 3, parentId: 2 }]), 3);
});

// ─── buildPathSet ─────────────────────────────────────────────────────────

test("buildPathSet: null anchor → empty set", () => {
  const nodes = [{ id: 1, parentId: null }, { id: 2, parentId: 1 }];
  const set = buildPathSet(null, nodes);
  assert.equal(set.size, 0);
});

test("buildPathSet: linear chain anchor=3 → {1,2,3}", () => {
  const nodes: CongoNode[] = [
    { id: 1, parentId: null },
    { id: 2, parentId: 1 },
    { id: 3, parentId: 2 },
    { id: 4, parentId: 3 },
  ];
  const set = buildPathSet(3, nodes);
  assert.deepEqual([...set].sort((a, b) => a - b), [1, 2, 3]);
});

test("buildPathSet: branched tree anchor=3 (sibling of 4,5 under node 2) → {1,2,3}", () => {
  // Tree: 1→2, 2→3, 2→4, 2→5
  const nodes: CongoNode[] = [
    { id: 1, parentId: null },
    { id: 2, parentId: 1 },
    { id: 3, parentId: 2 },
    { id: 4, parentId: 2 },
    { id: 5, parentId: 2 },
  ];
  const set = buildPathSet(3, nodes);
  assert.deepEqual([...set].sort((a, b) => a - b), [1, 2, 3]);
  assert.ok(!set.has(4));
  assert.ok(!set.has(5));
});

// ─── parseDirective ──────────────────────────────────────────────────────

test("parseDirective: /congo (no arg)", () => {
  assert.deepEqual(parseDirective("/congo"), { kind: "congo-status" });
});

test("parseDirective: /congo status", () => {
  assert.deepEqual(parseDirective("/congo status"), { kind: "congo-status" });
});

test("parseDirective: /congo list", () => {
  assert.deepEqual(parseDirective("/congo list"), { kind: "congo-list" });
});

test("parseDirective: /congo 0/3/-1/-2", () => {
  assert.deepEqual(parseDirective("/congo 0"), { kind: "congo-set", target: 0 });
  assert.deepEqual(parseDirective("/congo 3"), { kind: "congo-set", target: 3 });
  assert.deepEqual(parseDirective("/congo -1"), { kind: "congo-back", steps: 1 });
  assert.deepEqual(parseDirective("/congo -2"), { kind: "congo-back", steps: 2 });
});

test("parseDirective: /mode (no arg) and /mode status", () => {
  assert.deepEqual(parseDirective("/mode"), { kind: "mode-status" });
  assert.deepEqual(parseDirective("/mode status"), { kind: "mode-status" });
});

test("parseDirective: /mode default and /mode freeze (canonical)", () => {
  assert.deepEqual(parseDirective("/mode default"), { kind: "mode-set", mode: "default" });
  assert.deepEqual(parseDirective("/mode freeze"), { kind: "mode-set", mode: "freeze" });
});

test("parseDirective: /mode fork and /mode goldfish are NOT recognised (no backwards compat)", () => {
  assert.equal(parseDirective("/mode fork"), null);
  assert.equal(parseDirective("/mode goldfish"), null);
});

test("parseDirective: only the FIRST line is parsed", () => {
  assert.deepEqual(parseDirective("/congo 3\nplus some prose"), { kind: "congo-set", target: 3 });
});

test("parseDirective: leading/trailing whitespace tolerated", () => {
  assert.deepEqual(parseDirective("  /congo 3  "), { kind: "congo-set", target: 3 });
});

test("parseDirective: non-directive text returns null", () => {
  assert.equal(parseDirective("just a normal instruction"), null);
  assert.equal(parseDirective("/skill:something"), null);
  assert.equal(parseDirective("/congo abc"), null);
  assert.equal(parseDirective("/mode bogus"), null);
  assert.equal(parseDirective("/congo --1"), null);
});

// ─── applyDirective: /mode freeze ────────────────────────────────────────

test("applyDirective: /mode freeze from default — anchor stays, mode flips", () => {
  const s = linearState(3); // default mode, anchor=3
  const r = applyDirective(s, { kind: "mode-set", mode: "freeze" }, 3);
  assert.equal(r.next.mode, "freeze");
  assert.equal(r.next.anchorNodeId, 3); // stays
  assert.equal(r.changed, true);
});

test("applyDirective: /mode freeze when anchorNodeId !== latestNodeId — anchor stays where it is", () => {
  // User navigated back to node 2 while in default mode.
  const s: CongoState = { ...linearState(5), anchorNodeId: 2 };
  const r = applyDirective(s, { kind: "mode-set", mode: "freeze" }, 5);
  assert.equal(r.next.mode, "freeze");
  assert.equal(r.next.anchorNodeId, 2); // stays at 2, not snapped to 5
  assert.equal(r.changed, true);
});

test("applyDirective: /mode freeze already in freeze — no-op", () => {
  const s: CongoState = { ...linearState(3, "freeze") };
  const r = applyDirective(s, { kind: "mode-set", mode: "freeze" }, 3);
  assert.equal(r.changed, false);
  assert.equal(r.next.anchorNodeId, 3);
});

test("applyDirective: /mode freeze with anchorNodeId=null — stays null (freeze-on-first pending)", () => {
  const s: CongoState = { schemaVersion: 3, mode: "default", anchorNodeId: null, nodes: [] };
  const r = applyDirective(s, { kind: "mode-set", mode: "freeze" }, 0);
  assert.equal(r.next.mode, "freeze");
  assert.equal(r.next.anchorNodeId, null); // stays null; freeze-on-first handled in appendOpenerNode
});

// ─── applyDirective: /mode default ───────────────────────────────────────

test("applyDirective: /mode default from freeze — anchor snaps to latestNodeId", () => {
  const s: CongoState = { ...linearState(5, "freeze"), anchorNodeId: 2 };
  const r = applyDirective(s, { kind: "mode-set", mode: "default" }, 5);
  assert.equal(r.next.mode, "default");
  assert.equal(r.next.anchorNodeId, 5); // snapped to latest
  assert.equal(r.changed, true);
});

test("applyDirective: /mode default from default — anchor snaps to latest (idempotent on linear)", () => {
  const s = linearState(3); // anchor=3, latest=3
  const r = applyDirective(s, { kind: "mode-set", mode: "default" }, 3);
  assert.equal(r.next.mode, "default");
  assert.equal(r.next.anchorNodeId, 3);
  // changed=false because anchor was already at latest and mode was already default
  assert.equal(r.changed, false);
});

test("applyDirective: /mode default when anchor was manually navigated back — snaps forward", () => {
  const s: CongoState = { ...linearState(5), anchorNodeId: 2 };
  const r = applyDirective(s, { kind: "mode-set", mode: "default" }, 5);
  assert.equal(r.next.anchorNodeId, 5); // snapped
  assert.equal(r.changed, true);
});

// ─── applyDirective: /congo N (anchor set) ────────────────────────────────

test("applyDirective: /congo N sets anchorNodeId to N", () => {
  const s = linearState(5);
  const r = applyDirective(s, { kind: "congo-set", target: 3 }, 5);
  assert.equal(r.next.anchorNodeId, 3);
  assert.equal(r.changed, true);
});

test("applyDirective: /congo 0 sets anchorNodeId to null", () => {
  const s = linearState(5);
  const r = applyDirective(s, { kind: "congo-set", target: 0 }, 5);
  assert.equal(r.next.anchorNodeId, null);
  assert.equal(r.changed, true);
});

test("applyDirective: /congo N when N not in nodes → no change, error ack", () => {
  const s = linearState(5);
  const r = applyDirective(s, { kind: "congo-set", target: 99 }, 5);
  assert.equal(r.next.anchorNodeId, 5); // unchanged
  assert.equal(r.changed, false);
  assert.match(r.ack, /not found/);
});

test("applyDirective: /congo N same as current anchor → no change", () => {
  const s = linearState(3); // anchor=3
  const r = applyDirective(s, { kind: "congo-set", target: 3 }, 3);
  assert.equal(r.changed, false);
});

// ─── applyDirective: /congo -K (parent walk) ─────────────────────────────

test("applyDirective: /congo -1 walks one step up parent chain", () => {
  const s = linearState(5); // anchor=5, parent of 5 is 4
  const r = applyDirective(s, { kind: "congo-back", steps: 1 }, 5);
  assert.equal(r.next.anchorNodeId, 4);
  assert.equal(r.changed, true);
});

test("applyDirective: /congo -K walks K steps up", () => {
  const s = linearState(5); // anchor=5, chain 5→4→3→2→1
  const r = applyDirective(s, { kind: "congo-back", steps: 3 }, 5);
  assert.equal(r.next.anchorNodeId, 2);
});

test("applyDirective: /congo -K clamps to root when K > depth", () => {
  const s = linearState(3); // depth=3 (anchor=3, parent=2, parent=1, parent=null)
  const r = applyDirective(s, { kind: "congo-back", steps: 10 }, 3);
  assert.equal(r.next.anchorNodeId, null); // hit root
  assert.equal(r.changed, true);
});

test("applyDirective: /congo -K from anchorNodeId=null — no-op with 'already at root' ack", () => {
  const s: CongoState = { schemaVersion: 3, mode: "freeze", anchorNodeId: null, nodes: [] };
  const r = applyDirective(s, { kind: "congo-back", steps: 1 }, 0);
  assert.equal(r.next.anchorNodeId, null);
  assert.equal(r.changed, false);
  assert.match(r.ack, /root/);
});

// ─── appendOpenerNode ─────────────────────────────────────────────────────

test("appendOpenerNode: default mode, empty state → first node (openerIndex=1), anchor=1", () => {
  const s = defaultCongoState();
  const { state: next, node } = appendOpenerNode(s, 1);
  assert.equal(node.id, 1);
  assert.equal(node.parentId, null);
  assert.equal(next.anchorNodeId, 1);
  assert.equal(next.nodes.length, 1);
});

test("appendOpenerNode: default mode, existing chain → anchor advances", () => {
  const s = linearState(3); // anchor=3
  const { state: next, node } = appendOpenerNode(s, 4);
  assert.equal(node.id, 4);
  assert.equal(node.parentId, 3); // child of current anchor
  assert.equal(next.anchorNodeId, 4); // advanced
});

test("appendOpenerNode: freeze mode, anchor set → node attaches to anchor, anchor unchanged", () => {
  const s: CongoState = { ...linearState(2, "freeze"), anchorNodeId: 2 };
  const { state: next, node } = appendOpenerNode(s, 3);
  assert.equal(node.id, 3);
  assert.equal(node.parentId, 2); // child of anchor
  assert.equal(next.anchorNodeId, 2); // anchor stays frozen
});

test("appendOpenerNode: freeze mode, anchor=null, nodes empty — freeze-on-first: anchor snaps to new node", () => {
  const s: CongoState = { schemaVersion: 3, mode: "freeze", anchorNodeId: null, nodes: [] };
  const { state: next, node } = appendOpenerNode(s, 1);
  assert.equal(node.id, 1);
  assert.equal(node.parentId, null); // root
  assert.equal(next.anchorNodeId, 1); // freeze-on-first: anchor snapped
});

test("appendOpenerNode: freeze mode, anchor=null, nodes non-empty (post /congo 0) — multi-root, anchor stays null", () => {
  const s: CongoState = {
    schemaVersion: 3,
    mode: "freeze",
    anchorNodeId: null, // user issued /congo 0 explicitly
    nodes: [{ id: 1, parentId: null }, { id: 2, parentId: null }], // prior roots
  };
  const { state: next, node } = appendOpenerNode(s, 3);
  assert.equal(node.id, 3);
  assert.equal(node.parentId, null); // another root
  assert.equal(next.anchorNodeId, null); // stays null (not freeze-on-first — nodes were non-empty)
});

test("appendOpenerNode: mid-session start — node.id equals explicit openerIndex, not nodes.length+1", () => {
  // wp loaded mid-session after 4 prior openers. Congo has no nodes yet.
  const s = defaultCongoState();
  const { state: next, node } = appendOpenerNode(s, 5);
  assert.equal(node.id, 5); // NOT 1 (nodes.length+1)
  assert.equal(node.parentId, null);
  assert.equal(next.anchorNodeId, 5);
});

// ─── reconcileWithSession ─────────────────────────────────────────────────

test("reconcileWithSession: no-op when state matches session exactly", () => {
  const s = linearState(3); // nodes {1,2,3}, anchor=3
  const { state: out, changed } = reconcileWithSession(s, 3);
  assert.equal(changed, false);
  assert.equal(out, s); // same reference
});

test("reconcileWithSession: no-op when both empty", () => {
  const s = defaultCongoState();
  const { state: out, changed } = reconcileWithSession(s, 0);
  assert.equal(changed, false);
  assert.equal(out, s);
});

test("reconcileWithSession: backfills missing positions as orphan roots", () => {
  // Congo has node {id:3} (loaded mid-session). Session has 5 openers.
  // Positions 1,2,4,5 are missing.
  const s: CongoState = {
    schemaVersion: 3,
    mode: "default",
    anchorNodeId: 3,
    nodes: [{ id: 3, parentId: null }],
  };
  const { state: out, changed } = reconcileWithSession(s, 5);
  assert.equal(changed, true);
  assert.equal(out.nodes.length, 5);
  // Sorted by id.
  assert.deepEqual(out.nodes.map(n => n.id), [1, 2, 3, 4, 5]);
  // New nodes are orphan roots.
  assert.equal(out.nodes.find(n => n.id === 1)!.parentId, null);
  assert.equal(out.nodes.find(n => n.id === 4)!.parentId, null);
  // Existing node 3 preserved with its original parentId.
  assert.equal(out.nodes.find(n => n.id === 3)!.parentId, null);
  // Anchor preserved (3 is still a valid node).
  assert.equal(out.anchorNodeId, 3);
});

test("reconcileWithSession: out-of-range id detected, drops all nodes, rebuilds, resets anchor", () => {
  // Old buggy state: node.id=99 but sessionOpenerCount=3.
  const s: CongoState = {
    schemaVersion: 3,
    mode: "freeze",
    anchorNodeId: 99,
    nodes: [{ id: 99, parentId: null }],
  };
  const { state: out, changed } = reconcileWithSession(s, 3);
  assert.equal(changed, true);
  assert.equal(out.nodes.length, 3);
  assert.deepEqual(out.nodes.map(n => n.id), [1, 2, 3]);
  assert.ok(out.nodes.every(n => n.parentId === null)); // all orphan roots
  assert.equal(out.anchorNodeId, null); // reset
  assert.equal(out.mode, "freeze"); // mode preserved
});

test("reconcileWithSession: sessionOpenerCount=0, nodes empty — no-op (same reference)", () => {
  const s = defaultCongoState();
  const { changed } = reconcileWithSession(s, 0);
  assert.equal(changed, false);
});

test("reconcileWithSession: with exclude semantics — count excluding current opener produces no backfill for in-progress node", () => {
  // Simulates what happens in tool_result handler:
  // state has nodes {1,2}, session branch has 3 openers but current is excluded.
  // countOpenersInBranch(ctx, excludeId) returns 2 (not 3).
  // reconcileWithSession should be a no-op (state already covers 1..2).
  const s: CongoState = {
    schemaVersion: 3,
    mode: "default",
    anchorNodeId: 2,
    nodes: [{ id: 1, parentId: null }, { id: 2, parentId: 1 }],
  };
  const { state: out, changed } = reconcileWithSession(s, 2); // 2 = count excluding current
  assert.equal(changed, false);
  assert.equal(out, s); // same reference, no backfill
  // If we had NOT excluded (count=3), it would backfill:
  const { changed: wouldHaveChanged } = reconcileWithSession(s, 3);
  assert.equal(wouldHaveChanged, true); // confirms the bug without the fix
});

// ─── parseCliWaitResult ──────────────────────────────────────────────────

test("parseCliWaitResult: found:true JSON returns instruction", () => {
  const text = JSON.stringify({ success: true, found: true, instruction: "do X" });
  const r = parseCliWaitResult(text);
  assert.ok(r !== null);
  assert.equal(r!.instruction, "do X");
});

test("parseCliWaitResult: found:false returns null", () => {
  const text = JSON.stringify({ success: true, found: false, continue: true });
  assert.equal(parseCliWaitResult(text), null);
});

test("parseCliWaitResult: sentinel (found:false, silent_loop) returns null", () => {
  const text = makeSentinelJson("some ack");
  assert.equal(parseCliWaitResult(text), null);
});

test("parseCliWaitResult: tolerates leading noise", () => {
  const text = "bash output\n" + JSON.stringify({ found: true, instruction: "test" });
  const r = parseCliWaitResult(text);
  assert.ok(r !== null);
  assert.equal(r!.instruction, "test");
});

// ─── makeSilentLoopJson ──────────────────────────────────────────────────

test("makeSilentLoopJson: returns found:false, silent_loop:true", () => {
  const obj = JSON.parse(makeSilentLoopJson());
  assert.equal(obj.found, false);
  assert.equal(obj.silent_loop, true);
});

// ─── filterContext ────────────────────────────────────────────────────────

// Build a realistic message stream: [anchor user msg] + N [assistant+opener] pairs.
function buildMessages(n: number): any[] {
  const msgs: any[] = [
    { role: "user", content: "watch this file for instructions", timestamp: Date.now() },
  ];
  for (let i = 1; i <= n; i++) {
    const tcId = `tc${i}`;
    msgs.push(assistantMsg(tcId));
    msgs.push(openerMsg(`instruction ${i}`, tcId));
  }
  return msgs;
}

test("filterContext: pass-through when nodes empty (reference identity)", () => {
  const s = defaultCongoState();
  const msgs = buildMessages(3);
  const result = filterContext(msgs, s);
  assert.equal(result, msgs); // same reference
});

test("filterContext: pass-through when anchor === latestNodeId (reference identity)", () => {
  const s = linearState(3); // default mode, anchor=3=latest, linear chain
  const msgs = buildMessages(3);
  const result = filterContext(msgs, s);
  // Linear chain: all segments on path — same reference returned.
  assert.equal(result, msgs);
});

test("filterContext: branched history with anchor===latest drops off-path sibling", () => {
  // Scenario: nodes 1 and 2 both branch off root (parentId:null and parentId:1).
  // Node 3 also branches off node 1 (sibling of 2). Anchor=3=latest.
  // Path from 3 to root: 3→1→null = {1, 3}. Node 2 is NOT on this path.
  // Previously the anchorNodeId===latest pass-through would have skipped all
  // filtering and returned all 3 segments. Now it correctly drops segment 2.
  const nodes: CongoNode[] = [
    { id: 1, parentId: null },
    { id: 2, parentId: 1 },  // off-path sibling
    { id: 3, parentId: 1 },  // current (latest)
  ];
  const s: CongoState = { schemaVersion: 3, mode: "default", anchorNodeId: 3, nodes };
  const msgs = buildMessages(3);
  const result = filterContext(msgs, s);
  // Expected: anchor block (1 user) + seg1 (node 1, on path) + seg3 (current) = 5 msgs.
  // Seg2 (node 2, off-path sibling) is dropped.
  assert.equal(result.length, 5);
  assertNoOrphans(result);
  const instructions = result
    .filter((m: any) => m.role === "toolResult")
    .map((m: any) => { try { return JSON.parse(m.content?.[0]?.text)?.instruction; } catch { return null; } })
    .filter(Boolean);
  assert.deepEqual(instructions, ["instruction 1", "instruction 3"]);
});

test("filterContext: freeze at node 2 — segments 1,2 + current overlay (5 total, 3 segments)", () => {
  // 5 segments, freeze at 2, current = segment 5.
  // Tree: 1→2→3, 2→4, 2→5 (3,4,5 are siblings of anchor=2).
  const nodes: CongoNode[] = [
    { id: 1, parentId: null },
    { id: 2, parentId: 1 },
    { id: 3, parentId: 2 },
    { id: 4, parentId: 2 },
    { id: 5, parentId: 2 },
  ];
  const s: CongoState = { schemaVersion: 3, mode: "freeze", anchorNodeId: 2, nodes };
  const msgs = buildMessages(5);
  const result = filterContext(msgs, s);
  // Should contain: anchor block + segs 1,2,5.
  // Segs 3,4 excluded. Each seg is 2 messages (assistant+opener).
  // Anchor block = 1 user msg.
  // 3 segments * 2 = 6 messages + 1 anchor = 7 total.
  assert.equal(result.length, 7);
  assertNoOrphans(result);
  // Verify segment 3 and 4 are excluded (instruction 3 and 4 not in result).
  const instructions = result
    .filter((m: any) => m.role === "toolResult")
    .map((m: any) => {
      const t = m.content?.[0]?.text;
      try { return JSON.parse(t)?.instruction; } catch { return null; }
    })
    .filter(Boolean);
  assert.ok(instructions.includes("instruction 1"));
  assert.ok(instructions.includes("instruction 2"));
  assert.ok(instructions.includes("instruction 5"));
  assert.ok(!instructions.includes("instruction 3"));
  assert.ok(!instructions.includes("instruction 4"));
});

test("filterContext: off-path navigation — /congo 3 when 3 is sibling of 4,5", () => {
  // Tree: 1→2→{3,4,5}. Anchor=3. Current overlay = 6 (child of 3).
  const nodes: CongoNode[] = [
    { id: 1, parentId: null },
    { id: 2, parentId: 1 },
    { id: 3, parentId: 2 },
    { id: 4, parentId: 2 },
    { id: 5, parentId: 2 },
    { id: 6, parentId: 3 },
  ];
  const s: CongoState = { schemaVersion: 3, mode: "freeze", anchorNodeId: 3, nodes };
  const msgs = buildMessages(6);
  const result = filterContext(msgs, s);
  // pathSet = {1,2,3}. Show segs 1,2,3,6 (6 is overlay).
  // 4 segments * 2 + 1 anchor = 9.
  assert.equal(result.length, 9);
  assertNoOrphans(result);
  const instructions = result
    .filter((m: any) => m.role === "toolResult")
    .map((m: any) => {
      try { return JSON.parse(m.content?.[0]?.text)?.instruction; } catch { return null; }
    })
    .filter(Boolean);
  assert.ok(instructions.includes("instruction 1"));
  assert.ok(instructions.includes("instruction 2"));
  assert.ok(instructions.includes("instruction 3"));
  assert.ok(instructions.includes("instruction 6"));
  assert.ok(!instructions.includes("instruction 4"));
  assert.ok(!instructions.includes("instruction 5"));
});

test("filterContext: anchorNodeId=null (multi-root) — only anchor block + overlay", () => {
  const nodes: CongoNode[] = [
    { id: 1, parentId: null },
    { id: 2, parentId: null },
    { id: 3, parentId: null }, // current
  ];
  const s: CongoState = { schemaVersion: 3, mode: "freeze", anchorNodeId: null, nodes };
  const msgs = buildMessages(3);
  const result = filterContext(msgs, s);
  // pathSet = {} (empty). Only overlay (seg 3) + anchor block.
  // anchor = 1 user msg. overlay = 2 msgs. total = 3.
  assert.equal(result.length, 3);
  assertNoOrphans(result);
  const instructions = result
    .filter((m: any) => m.role === "toolResult")
    .map((m: any) => {
      try { return JSON.parse(m.content?.[0]?.text)?.instruction; } catch { return null; }
    })
    .filter(Boolean);
  assert.equal(instructions.length, 1);
  assert.equal(instructions[0], "instruction 3"); // only overlay
});

test("filterContext: orphan safety — excluded segment's toolCall is stripped", () => {
  // Build messages where seg 2 is excluded (freeze at 1).
  const nodes: CongoNode[] = [
    { id: 1, parentId: null },
    { id: 2, parentId: 1 },
  ];
  const s: CongoState = { schemaVersion: 3, mode: "freeze", anchorNodeId: 1, nodes };
  const msgs = buildMessages(2);
  const result = filterContext(msgs, s);
  assertNoOrphans(result);
});

test("filterContext: post-compaction — segIdx vs node.id divergence (regression for pathSet.has(segIdx) bug)", () => {
  // Scenario: 10 openers in state, but compaction has dropped openers 1–5 from
  // the visible message stream. state.nodes still has all 10. anchor=7 (in the
  // path of latest=10 via chain 1→10). pathSet (node ids) = {1..7}.
  //
  // Visible openers: 6,7,8,9,10 → N=5, segIdx 1..5.
  // CORRECT behaviour: openers 6 and 7 are in path → kept;
  //                    openers 8, 9 are off-path → dropped;
  //                    opener 10 is current overlay → kept.
  // The buggy `pathSet.has(segIdx)` instead asks pathSet.has(1..4), which all
  // return true (since pathSet is {1..7}), so it would keep everything.
  const nodes: CongoNode[] = [];
  for (let i = 1; i <= 10; i++) {
    nodes.push({ id: i, parentId: i === 1 ? null : i - 1 });
  }
  const s: CongoState = { schemaVersion: 3, mode: "freeze", anchorNodeId: 7, nodes };
  // buildMessages(5) produces 5 visible openers labelled "instruction 1".."instruction 5";
  // semantically these stand in for openers 6..10 post-compaction. The labels
  // don't matter — only the count and ordering do, since the fix uses tail-
  // alignment between state.nodes and openerIdxs.
  const msgs = buildMessages(5);
  const result = filterContext(msgs, s);
  // Expected kept: anchor block (1 user msg) + segs 1,2,5 (each 2 msgs) = 7.
  // Buggy version returns full input (11 msgs).
  assert.equal(result.length, 7);
  assertNoOrphans(result);
  const visibleInstructions = result
    .filter((m: any) => m.role === "toolResult")
    .map((m: any) => {
      try { return JSON.parse(m.content?.[0]?.text)?.instruction; } catch { return null; }
    })
    .filter(Boolean);
  // Segs 1,2 (= visible openers for nodes 6,7) and overlay (= node 10) kept.
  assert.deepEqual(visibleInstructions.sort(), ["instruction 1", "instruction 2", "instruction 5"]);
});

test("filterContext: defensive anchor sanitation — smoke test (no crash, sane output)", () => {
  // The sanitation guard covers a theoretical case where a found:true result
  // appears in the anchor block before the first real opener. In practice this
  // cannot be triggered by construction (the same detection function that
  // identifies openers is also used in the sanitation sweep). This test
  // verifies filterContext doesn't crash on a normal 2-segment session with
  // a non-opener toolResult in the anchor block.
  const anchorToolCallId = "tc-anchor";
  const msgs: any[] = [
    { role: "user", content: "watch this", timestamp: Date.now() },
    assistantMsg(anchorToolCallId),
    // A silent-loop (found:false) in the anchor block — safe, not an opener.
    silentMsg(anchorToolCallId),
    // Real seg 1:
    assistantMsg("tc1"),
    openerMsg("instruction 1", "tc1"),
    // Real seg 2 (current):
    assistantMsg("tc2"),
    openerMsg("instruction 2", "tc2"),
  ];
  const nodes: CongoNode[] = [{ id: 1, parentId: null }, { id: 2, parentId: 1 }];
  const s: CongoState = { schemaVersion: 3, mode: "freeze", anchorNodeId: 1, nodes };
  const result = filterContext(msgs, s);
  // Should not throw. Should contain both instructions (1 on path, 2 is overlay).
  assert.ok(Array.isArray(result));
  assertNoOrphans(result);
  const instructions = result
    .filter((m: any) => m.role === "toolResult")
    .map((m: any) => {
      try { return JSON.parse(m.content?.[0]?.text)?.instruction; } catch { return null; }
    })
    .filter(Boolean);
  assert.ok(instructions.includes("instruction 1"));
  assert.ok(instructions.includes("instruction 2"));
});

// ─── buildCongoList ───────────────────────────────────────────────────────

// buildCongoList needs an ExtensionContext to walk the branch. We mock it minimally.
function mockCtx(instructions: string[]): any {
  // Build branch entries: each instruction becomes a found:true toolResult.
  const entries = instructions.map((instruction, idx) => ({
    type: "message",
    id: `e${idx}`,
    parentId: idx === 0 ? null : `e${idx - 1}`,
    timestamp: new Date().toISOString(),
    message: openerMsg(instruction, `tc${idx}`),
  }));
  return {
    sessionManager: {
      getBranch: () => entries,
    },
  };
}

test("buildCongoList: empty (no nodes) — graceful message", () => {
  const s = defaultCongoState();
  const ctx = mockCtx([]);
  const result = buildCongoList(ctx, s);
  assert.match(result, /no instructions yet/);
});

test("buildCongoList: linear tree (default mode, 3 nodes) — tree display", () => {
  const s = linearState(3); // anchor=3
  const ctx = mockCtx(["do A", "do B", "do C"]);
  const result = buildCongoList(ctx, s);
  assert.match(result, /\[ANCHOR\]/);
  assert.match(result, /do A/);
  assert.match(result, /do B/);
  assert.match(result, /do C/);
  assert.match(result, /\[current\]/);
});

test("buildCongoList: freeze mode with branches — off-path markers", () => {
  // anchor=2, nodes 3,4,5 are children of 2 (siblings).
  const nodes: CongoNode[] = [
    { id: 1, parentId: null },
    { id: 2, parentId: 1 },
    { id: 3, parentId: 2 },
    { id: 4, parentId: 2 },
    { id: 5, parentId: 2 },
  ];
  const s: CongoState = { schemaVersion: 3, mode: "freeze", anchorNodeId: 2, nodes };
  const ctx = mockCtx(["A", "B", "C", "D", "E"]);
  const result = buildCongoList(ctx, s);
  assert.match(result, /\[ANCHOR\]/);
  assert.match(result, /\[off-path\]/);
  assert.match(result, /\[current\]/);
  // Nodes 3 and 4 should be [off-path]; node 5 is [current].
  const lines = result.split("\n");
  const line3 = lines.find(l => l.includes("3:"));
  const line5 = lines.find(l => l.includes("5:"));
  assert.ok(line3?.includes("[off-path]"), `Expected [off-path] on node 3 line: ${line3}`);
  assert.ok(line5?.includes("[current]"), `Expected [current] on node 5 line: ${line5}`);
});

test("buildCongoList: multi-root (anchor=null) — flat display with off-path", () => {
  const nodes: CongoNode[] = [
    { id: 1, parentId: null },
    { id: 2, parentId: null },
    { id: 3, parentId: null },
  ];
  const s: CongoState = { schemaVersion: 3, mode: "freeze", anchorNodeId: null, nodes };
  const ctx = mockCtx(["A", "B", "C"]);
  const result = buildCongoList(ctx, s);
  // All 3 are roots; 1 and 2 are [off-path], 3 is [current].
  assert.match(result, /anchor=∅/);
  assert.match(result, /\[off-path\]/);
  assert.match(result, /\[current\]/);
});
