/**
 * congo-picker.ts — Interactive TUI picker for /congo list navigation.
 *
 * Opens a SelectList in the editor area (full-area swap, like pi's /tree) showing
 * the virtual congo node tree. User arrows to a node and presses Enter to
 * set the anchor to that node.
 *
 * Only opened when ctx.hasUI === true and agent is idle (command handler context).
 * Non-TUI surfaces fall back to the textual buildCongoList output.
 *
 * Pure logic (buildPickerItems, formatPickerLabel) lives in congo.ts so it
 * can be unit-tested without pulling in the pi-tui dependency.
 */

import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DynamicBorder } from "@earendil-works/pi-coding-agent";
import type { SelectItem } from "@earendil-works/pi-tui";
import { Container, SelectList, Text } from "@earendil-works/pi-tui";

import {
  applyDirective,
  buildPickerItems,
  countOpenersInBranch,
  formatPickerLabel,
  getOpenerPreviews,
  loadCongoState,
  saveCongoState,
  type CongoState,
} from "./congo.ts";

/**
 * Open the interactive congo picker in the editor area (full-area swap).
 * Resolves when user selects a node (applies /congo N) or cancels.
 * Called only when ctx.hasUI === true.
 *
 * @param congoStatusDesc - The status bar formatter from index.ts (avoids circular dep).
 */
export async function openCongoPicker(
  pi: ExtensionAPI,
  ctx: ExtensionContext,
  congoStatusDesc: (state: CongoState) => string | null,
): Promise<void> {
  const state = loadCongoState(ctx);

  if (state.nodes.length === 0) {
    ctx.ui.notify("[congo] no instructions yet — send some instructions first", "info");
    return;
  }

  const previews = getOpenerPreviews(ctx);
  const pickerItems = buildPickerItems(state, previews);
  const currentMax = countOpenersInBranch(ctx);

  // Build SelectList items.
  // Prepend a root (∅) item so the SelectList cursor starts at "no anchor" rather
  // than node 1. Without this, opening the picker after /congo 0 highlights node 1
  // (first list entry) even though node 1 is [off-path] and excluded from context.
  const selectedNodeId = await ctx.ui.custom<number | null>(
    (tui, theme, _kb, done) => {
      // Build items inside the callback so theme is available for anchor colouring.
      const rootIsAnchor = state.anchorNodeId === null;
      const rootLabel = rootIsAnchor
        ? "∅  overlay-only (no history) [ANCHOR]"
        : "∅  overlay-only (no history)";
      const rootItem: SelectItem = {
        value: "0",
        label: rootIsAnchor ? theme.fg("warning", rootLabel) : rootLabel,
      };

      const selectItems: SelectItem[] = [
        rootItem,
        ...pickerItems.map((item) => {
          const label = formatPickerLabel(item);
          return {
            value: String(item.nodeId),
            label: item.isAnchor ? theme.fg("warning", label) : label,
          };
        }),
      ];

      const container = new Container();

      // Top border.
      container.addChild(new DynamicBorder((s: string) => theme.fg("accent", s)));

      // Title.
      container.addChild(
        new Text(theme.fg("accent", theme.bold("Navigate the congo tree")), 1, 0),
      );

      // State summary.
      const anchorLabel =
        state.anchorNodeId === null ? "∅" : `node ${state.anchorNodeId}`;
      container.addChild(
        new Text(
          theme.fg(
            "muted",
            `anchor=${anchorLabel} · mode=${state.mode} · ${state.nodes.length} nodes`,
          ),
          1,
          0,
        ),
      );

      // SelectList.
      const maxVisible = Math.min(selectItems.length + 1, 15);
      const selectList = new SelectList(selectItems, maxVisible, {
        selectedPrefix: (t) => theme.fg("accent", t),
        selectedText: (t) => theme.fg("accent", t),
        description: (t) => theme.fg("muted", t),
        scrollInfo: (t) => theme.fg("dim", t),
        noMatch: (t) => theme.fg("warning", t),
      });
      selectList.onSelect = (item) => done(Number(item.value));
      selectList.onCancel = () => done(null);
      container.addChild(selectList);

      // Help footer.
      container.addChild(
        new Text(
          theme.fg("dim", "↑↓ navigate · enter set anchor · esc cancel"),
          1,
          0,
        ),
      );

      // Bottom border.
      container.addChild(new DynamicBorder((s: string) => theme.fg("accent", s)));

      return {
        render: (w: number) => container.render(w),
        invalidate: () => container.invalidate(),
        handleInput: (data: string) => {
          selectList.handleInput(data);
          tui.requestRender();
        },
      };
    },
    // No overlay: false (default) — component replaces the editor area full-screen,
    // identical to how pi's /tree and internal selectors work (showSelector path).
    // When done() is called, pi restores the original editor automatically.
  );

  if (selectedNodeId === null) return; // user cancelled

  // Apply /congo N.
  const result = applyDirective(
    state,
    { kind: "congo-set", target: selectedNodeId },
    currentMax,
  );
  if (result.changed) saveCongoState(pi, result.next);
  if (ctx.hasUI) {
    ctx.ui.notify(result.ack, "info");
    const desc = congoStatusDesc(result.next);
    ctx.ui.setStatus("congo", desc ?? undefined);
  }
}
