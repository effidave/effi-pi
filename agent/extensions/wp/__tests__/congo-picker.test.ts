/**
 * Unit tests for the pure exports of `congo-picker.ts`.
 *
 * Run from the wp/ directory:
 *
 *   node --test --experimental-strip-types __tests__/congo-picker.test.ts
 *
 * Only pure functions (buildPickerItems, formatPickerLabel) are tested here.
 * TUI rendering (SelectList, overlay, ANSI styling) is exercised manually.
 */

import test from "node:test";
import assert from "node:assert/strict";

import { buildPickerItems, formatPickerLabel } from "../congo.ts";
import type { CongoState } from "../congo.ts";

// ─── helpers ────────────────────────────────────────────────────────────

function makePreviews(ids: number[], texts?: string[]): Map<number, string> {
  const m = new Map<number, string>();
  ids.forEach((id, i) => m.set(id, texts?.[i] ?? `instruction ${id}`));
  return m;
}

// ─── buildPickerItems ────────────────────────────────────────────────────

test("buildPickerItems: empty nodes → empty array", () => {
  const s: CongoState = { schemaVersion: 3, mode: "default", anchorNodeId: null, nodes: [] };
  const items = buildPickerItems(s, new Map());
  assert.deepEqual(items, []);
});

test("buildPickerItems: linear tree, default mode, anchor=3 (latest)", () => {
  const s: CongoState = {
    schemaVersion: 3,
    mode: "default",
    anchorNodeId: 3,
    nodes: [
      { id: 1, parentId: null },
      { id: 2, parentId: 1 },
      { id: 3, parentId: 2 },
    ],
  };
  const previews = makePreviews([1, 2, 3]);
  const items = buildPickerItems(s, previews);
  assert.equal(items.length, 3);
  // Node 3 is anchor AND current (latest).
  assert.equal(items[2].nodeId, 3);
  assert.equal(items[2].isAnchor, true);
  assert.equal(items[2].isCurrent, true);
  assert.equal(items[2].isOffPath, false);
  // Node 1 is on the path to anchor (1→2→3).
  assert.equal(items[0].isAnchor, false);
  assert.equal(items[0].isCurrent, false);
  assert.equal(items[0].isOffPath, false);
});

test("buildPickerItems: freeze mode, anchor=2, siblings 3,4,5 — [off-path] except current", () => {
  // Tree: 1→2, 2→3, 2→4, 2→5
  const s: CongoState = {
    schemaVersion: 3,
    mode: "freeze",
    anchorNodeId: 2,
    nodes: [
      { id: 1, parentId: null },
      { id: 2, parentId: 1 },
      { id: 3, parentId: 2 },
      { id: 4, parentId: 2 },
      { id: 5, parentId: 2 },
    ],
  };
  const previews = makePreviews([1, 2, 3, 4, 5]);
  const items = buildPickerItems(s, previews);
  assert.equal(items.length, 5);

  const byId = new Map(items.map(i => [i.nodeId, i]));

  // Node 2 = anchor, not current (latest=5).
  assert.equal(byId.get(2)!.isAnchor, true);
  assert.equal(byId.get(2)!.isCurrent, false);
  assert.equal(byId.get(2)!.isOffPath, false);

  // Node 3, 4 = off-path (siblings, not on the path from anchor=2).
  assert.equal(byId.get(3)!.isOffPath, true);
  assert.equal(byId.get(4)!.isOffPath, true);

  // Node 5 = current (latest), not off-path.
  assert.equal(byId.get(5)!.isCurrent, true);
  assert.equal(byId.get(5)!.isOffPath, false);

  // Node 1 = on path (ancestor of anchor=2), not off-path.
  assert.equal(byId.get(1)!.isOffPath, false);
});

test("buildPickerItems: multi-root (anchor=null) — all [off-path] except current", () => {
  const s: CongoState = {
    schemaVersion: 3,
    mode: "freeze",
    anchorNodeId: null,
    nodes: [
      { id: 1, parentId: null },
      { id: 2, parentId: null },
      { id: 3, parentId: null },
    ],
  };
  const previews = makePreviews([1, 2, 3]);
  const items = buildPickerItems(s, previews);
  assert.equal(items.length, 3);
  // 1 and 2 are off-path; 3 is current.
  assert.equal(items[0].isOffPath, true);
  assert.equal(items[1].isOffPath, true);
  assert.equal(items[2].isCurrent, true);
  assert.equal(items[2].isOffPath, false);
});

test("buildPickerItems: missing preview → '(unknown)' fallback", () => {
  const s: CongoState = {
    schemaVersion: 3,
    mode: "default",
    anchorNodeId: 1,
    nodes: [{ id: 1, parentId: null }],
  };
  // Empty previews map.
  const items = buildPickerItems(s, new Map());
  assert.equal(items[0].preview, "(unknown)");
});

// ─── formatPickerLabel ───────────────────────────────────────────────────

test("formatPickerLabel: anchor node", () => {
  const item = {
    nodeId: 2,
    treePrefix: "  └─ ",
    preview: "refactor the auth module",
    isAnchor: true,
    isCurrent: false,
    isOffPath: false,
  };
  const label = formatPickerLabel(item);
  assert.ok(label.includes("[ANCHOR]"), label);
  assert.ok(!label.includes("[off-path]"), label);
  assert.ok(label.includes("2:"), label);
  assert.ok(label.includes("refactor the auth module"), label);
});

test("formatPickerLabel: current node (anchor+current)", () => {
  const item = {
    nodeId: 3,
    treePrefix: "└─ ",
    preview: "explain coverage",
    isAnchor: false,
    isCurrent: true,
    isOffPath: false,
  };
  const label = formatPickerLabel(item);
  assert.ok(label.includes("[current]"), label);
  assert.ok(!label.includes("[ANCHOR]"), label);
});

test("formatPickerLabel: off-path node", () => {
  const item = {
    nodeId: 4,
    treePrefix: "  ├─ ",
    preview: "rewrite testBar",
    isAnchor: false,
    isCurrent: false,
    isOffPath: true,
  };
  const label = formatPickerLabel(item);
  assert.ok(label.includes("[off-path]"), label);
  assert.ok(!label.includes("[ANCHOR]"), label);
  assert.ok(!label.includes("[current]"), label);
});

test("formatPickerLabel: normal on-path node (no markers)", () => {
  const item = {
    nodeId: 1,
    treePrefix: "└─ ",
    preview: "make the tests pass",
    isAnchor: false,
    isCurrent: false,
    isOffPath: false,
  };
  const label = formatPickerLabel(item);
  assert.ok(!label.includes("["), label); // no markers
  assert.ok(label.includes("make the tests pass"), label);
});
