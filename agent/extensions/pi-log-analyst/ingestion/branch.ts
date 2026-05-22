// Branch / leaf resolution per pi-log-analyst-spec §4.1.
// Operates on a list of parsed entries (may include custom_message + custom).
// Returns the active branch (root → leaf, conversation entries only).

import type { ParsedEntry, ParseWarning } from "../types.ts";
import { CONVERSATION_TYPES } from "../types.ts";

export function resolveBranch(
  entries: ParsedEntry[],
  warnings: ParseWarning[]
): ParsedEntry[] {
  if (entries.length === 0) return [];

  // Step 1: traversal map covers ALL entry types with an `id` field.
  const traversalMap = new Map<string, ParsedEntry>();
  for (const e of entries) {
    if ((e as any).id) traversalMap.set((e as any).id, e);
  }

  // Step 2: parentId set spans ALL entry types.
  const referencedAsParent = new Set<string>();
  for (const e of entries) {
    const pid = (e as any).parentId;
    if (pid) referencedAsParent.add(pid);
  }

  // Step 3: leaf candidates are conversation entries whose id is not referenced as a parent.
  const candidates: ParsedEntry[] = [];
  for (const e of entries) {
    if (!CONVERSATION_TYPES.has(e.type)) continue;
    const id = (e as any).id;
    if (!id) continue;
    if (!referencedAsParent.has(id)) candidates.push(e);
  }

  if (candidates.length === 0) return [];

  // Step 4–5: choose most recent if multiple.
  let leaf = candidates[0];
  if (candidates.length > 1) {
    candidates.sort((a, b) =>
      String((b as any).timestamp ?? "").localeCompare(String((a as any).timestamp ?? ""))
    );
    leaf = candidates[0];
    warnings.push({
      level: "warn",
      message:
        "Multiple leaf candidates found; using most recent by timestamp. Other branches ignored.",
    });
  }

  // Step 6: walk from leaf to root via traversal map (which includes custom/custom_message).
  const collected: ParsedEntry[] = [];
  let current: ParsedEntry | undefined = leaf;
  const visited = new Set<string>();
  while (current) {
    const cid = (current as any).id;
    if (cid && visited.has(cid)) {
      warnings.push({
        level: "warn",
        message: `Branch walk: cycle detected at ${cid}; truncating.`,
      });
      break;
    }
    if (cid) visited.add(cid);
    if (CONVERSATION_TYPES.has(current.type)) collected.push(current);
    const pid = (current as any).parentId as string | null | undefined;
    if (!pid) break;
    const parent = traversalMap.get(pid);
    if (!parent) {
      warnings.push({
        level: "warn",
        message: `Branch walk: parentId ${pid} not found; treating last resolved entry as branch root. Branch may be incomplete.`,
      });
      break;
    }
    current = parent;
  }

  return collected.reverse();
}
