/**
 * model-cost-border — extension that visually signals the cost multiplier of
 * the currently-selected model by:
 *
 *   1. Colouring the editor border (green → yellow → orange → red)
 *   2. Embedding a "✕N" label and a proportional cost bar in the top border
 *   3. Showing a coloured footer status badge via ctx.ui.setStatus()
 *
 * The colour escalates on the NEW multipliers (post-June 1 2026)
 * when that date has passed, and use CURRENT multipliers otherwise.
 *
 * Model-name matching: normalise the JSON "name" field to kebab-case and
 * compare against the pi model id (which is already kebab-case).
 *
 * Usage: drop this directory into ~/.pi/agent/extensions/ and /reload.
 */

import {
	CustomEditor,
	type ExtensionAPI,
	type ExtensionContext,
	type KeybindingsManager,
} from "@earendil-works/pi-coding-agent";
import type { EditorTheme, TUI } from "@earendil-works/pi-tui";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";

// ─── Multiplier data ──────────────────────────────────────────────────────────

const MULTIPLIERS_PATH =
	"C:/Users/DavidSant/.pi/agent/skills/copilot-billing/model-multipliers.json";

const NEW_MULTIPLIER_DATE = new Date("2026-06-01T00:00:00Z");

interface ModelEntry {
	name: string;
	vendor: string;
	current_multiplier: number | null;
	new_multiplier: number | null;
	category: string;
	note?: string;
}

interface MultipliersFile {
	description: string;
	models: ModelEntry[];
}

/** Normalise a display name to the kebab-case id pi uses, e.g. "Claude Sonnet 4.6" → "claude-sonnet-4.6" */
function nameToId(name: string): string {
	return name.toLowerCase().replace(/\s+/g, "-");
}

function loadMultipliers(): Map<string, { current: number | null; next: number | null }> {
	const map = new Map<string, { current: number | null; next: number | null }>();
	try {
		const raw = readFileSync(MULTIPLIERS_PATH, "utf-8");
		const data = JSON.parse(raw) as MultipliersFile;
		for (const m of data.models) {
			map.set(nameToId(m.name), {
				current: m.current_multiplier,
				next: m.new_multiplier,
			});
		}
	} catch (e) {
		console.error("[model-cost-border] Failed to load multipliers:", e);
	}
	return map;
}

function getActiveMultiplier(
	modelId: string,
	multipliers: Map<string, { current: number | null; next: number | null }>,
): number | null {
	const entry = multipliers.get(modelId.toLowerCase());
	if (!entry) return null;
	const useNew = new Date() >= NEW_MULTIPLIER_DATE;
	const value = useNew ? entry.next : entry.current;
	return value ?? null;
}

// ─── Colour helpers (raw ANSI – theme.fg() only has semantic slot names) ──────

type ColourFn = (text: string) => string;

function ansi(open: string): ColourFn {
	return (t) => `\x1b[${open}m${t}\x1b[0m`;
}

const COLOURS = {
	free:   ansi("38;5;28"),   // dark green  (0)
	cheap:  ansi("92"),        // bright green (≤0.5)
	low:    ansi("32"),        // green        (≤1)
	mid:    ansi("33"),        // yellow       (≤3)
	high:   ansi("38;5;208"), // orange       (≤10)
	vhigh:  ansi("91"),        // bright red   (≤20)
	xtreme: ansi("1;91"),      // bold bright red (>20)
};

function colourForMultiplier(m: number): ColourFn {
	if (m === 0)   return COLOURS.free;
	if (m <= 0.5)  return COLOURS.cheap;
	if (m <= 1)    return COLOURS.low;
	if (m <= 3)    return COLOURS.mid;
	if (m <= 10)   return COLOURS.high;
	if (m <= 20)   return COLOURS.vhigh;
	return COLOURS.xtreme;
}

// ─── Border line builder ──────────────────────────────────────────────────────

/**
 * Like the fitBorder helper in border-status-editor.ts but accepts a plain
 * string for the fill character (defaults to "─").
 */
function fitBorder(
	left: string,
	right: string,
	width: number,
	colour: ColourFn,
	fillChar = "─",
): string {
	if (width <= 0) return "";
	if (width === 1) return colour("─");

	const min = 3; // at least one gap char
	let l = left;
	let r = right;

	while (2 + visibleWidth(l) + visibleWidth(r) + min > width && visibleWidth(r) > 0) {
		r = truncateToWidth(r, Math.max(0, visibleWidth(r) - 1), "");
	}
	while (2 + visibleWidth(l) + visibleWidth(r) + min > width && visibleWidth(l) > 0) {
		l = truncateToWidth(l, Math.max(0, visibleWidth(l) - 1), "");
	}

	const gapW = Math.max(0, width - 2 - visibleWidth(l) - visibleWidth(r));
	return `${colour("─")}${l}${colour(fillChar.repeat(gapW))}${r}${colour("─")}`;
}

/**
 * A cost-bar string like "████░░░░" scaled to barWidth chars.
 * filled = fraction 0..1 of the bar to fill.
 */
function costBar(filled: number, barWidth: number, colour: ColourFn): string {
	const f = Math.round(Math.max(0, Math.min(1, filled)) * barWidth);
	const full = "█".repeat(f);
	const empty = "░".repeat(barWidth - f);
	return colour(full) + ansi("2")(empty); // dim the empty portion
}

// ─── CustomEditor subclass ────────────────────────────────────────────────────

// Shared mutable state the extension closure keeps alive across renders
interface BorderState {
	multiplier: number | null;
	modelId: string;
	tui: TUI | undefined;
}

function makeBorderEditor(
	state: BorderState,
	ctx: ExtensionContext,
	tui: TUI,
	theme: EditorTheme,
	keybindings: KeybindingsManager,
) {
	state.tui = tui;

	class CostBorderEditor extends CustomEditor {
		constructor() {
			super(tui, theme, keybindings, { paddingX: 0 });
		}

		override render(width: number): string[] {
			const m = state.multiplier;

			// If no multiplier data, fall back to the default editor unmodified
			if (m === null) {
				return super.render(width);
			}

			const colour = colourForMultiplier(m);

			// Repoint the inherited borderColor property so the parent render()
			// uses our colour for its own border characters.
			this.borderColor = colour;

			const lines = super.render(width);
			if (lines.length < 2) return lines;

			// Identify the actual editor border lines. The parent render() may
			// also return autocomplete-picker rows (typically appended ABOVE or
			// BELOW the editor when /skill etc. is open); those rows are NOT
			// border lines and MUST be preserved verbatim, otherwise we eat one
			// picker entry (observed: last skill in `/skill` dropdown silently
			// missing because lines[lastIdx] was the last picker row, not the
			// bottom editor border).
			//
			// Heuristic: a border line, after ANSI stripping, is dominated by
			// horizontal-line box-drawing characters. Anything else is editor
			// content, a picker row, or a separator.
			const isBorderLine = (line: string): boolean => {
				const stripped = line.replace(/\x1b\[[0-9;]*m/g, "");
				if (stripped.length === 0) return false;
				const hLine = stripped.match(/[\u2500\u2501]/g);
				return hLine !== null && hLine.length / stripped.length > 0.5;
			};

			let topBorderIdx = -1;
			let bottomBorderIdx = -1;
			for (let i = 0; i < lines.length; i++) {
				if (isBorderLine(lines[i]!)) {
					if (topBorderIdx === -1) topBorderIdx = i;
					bottomBorderIdx = i;
				}
			}

			// Bail out cleanly if we can't find a top/bottom border pair (e.g.,
			// theme uses different border glyphs, or pi changed the render shape).
			if (topBorderIdx === -1 || bottomBorderIdx === topBorderIdx) {
				return lines;
			}

			// ── Top border ──────────────────────────────────────────────────
			// multiplier: "✕1.0" or "✕9" (drop decimals for integers)
			const multiplier = colour(` ✕${Number.isInteger(m) ? m : m.toFixed(2)} `);

			// Cost bar immediately after the label, both on the left.
			// Scale so max = 27 (highest known multiplier); cap bar width at 20.
			const BAR_MAX = 27;
			const barW = Math.min(20, Math.max(0, width - visibleWidth(multiplier) - 6));
			const bar = barW > 0 ? costBar(m / BAR_MAX, barW, colour) + " " : "";
			const modelName = colour(` ${state.modelId} `);
			const leftContent = multiplier + bar + modelName;

			lines[topBorderIdx] = fitBorder(leftContent, "", width, colour);

			// ── Bottom border ────────────────────────────────────────────────
			// Show the model id coloured on the right.
			const modelLabel = colour(` ${state.modelId} `);
			lines[bottomBorderIdx] = fitBorder("", modelLabel, width, colour);

			return lines;
		}
	}

	return new CostBorderEditor();
}

// ─── Extension entry point ────────────────────────────────────────────────────

export default function (pi: ExtensionAPI) {
	const multipliers = loadMultipliers();

	// Shared state written by model_select, read by render()
	const state: BorderState = {
		multiplier: null,
		modelId: "unknown",
		tui: undefined,
	};

	/** Update state and the footer status badge, then request a re-render. */
	function applyModel(modelId: string, ctx: ExtensionContext) {
		state.modelId = modelId;
		state.multiplier = getActiveMultiplier(modelId, multipliers);

		const m = state.multiplier;
		const badge =
			m === null
				? ctx.ui.theme.fg("muted", `✕? ${modelId}`)
				: colourForMultiplier(m)(` ✕${Number.isInteger(m) ? m : m.toFixed(2)} `);

		ctx.ui.setStatus("model-cost", badge);
		state.tui?.requestRender();
	}

	pi.on("session_start", (_event, ctx) => {
		// Install the custom editor. The factory is called once per session start.
		ctx.ui.setEditorComponent((tui, theme, keybindings) =>
			makeBorderEditor(state, ctx, tui, theme, keybindings),
		);

		// Seed from whatever model is active right now (ctx.model may be undefined
		// on very first startup before a model is picked).
		if (ctx.model) {
			applyModel(ctx.model.id, ctx);
		}
	});

	pi.on("model_select", (event, ctx) => {
		applyModel(event.model.id, ctx);
	});

	pi.on("session_shutdown", () => {
		state.tui = undefined;
	});
}
