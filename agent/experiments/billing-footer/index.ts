// index.ts – billing-footer pi extension
//
// Replaces the default pi footer with a three-zone layout:
//
//   ↑48.2k ↓12.1k $0.234   💳 May $176.96 · today 214 req · ↻ 0:23   claude-sonnet-4.6 (main)
//   └── session stats ────┘  └────────── billing zone ────────────┘  └── model · git branch ──┘
//
// Right zone also renders extension-status chips (set via ctx.ui.setStatus) so
// extensions like role-switcher remain visible alongside the model/branch.
//
// After each agent completion the billing data is refreshed if the 1-minute cache
// is stale. 
// 
// Both the monthly total and today's request count are fetched from the
// billing API. Each successful fetch is written to a per-day log file
// in ~/.pi/agent/extensions/billing-footer/logs/ (7-day rolling window).
//
// Commands:
//   /billing-footer  – toggle the custom footer on/off (sticky across sessions)
//   /billing-refresh – force an immediate re-fetch
//   /billing-logs    – print the log directory path

import type { AssistantMessage } from "@earendil-works/pi-ai";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { truncateToWidth, visibleWidth } from "@earendil-works/pi-tui";

import { fetchBillingData, type BillingData, type BillingFetchError } from "./billing.js";
import { fmtTokens, isBillingFetchError } from "./helpers.js";
import { getLogsDir, writeLog } from "./logs.js";

// ── config ────────────────────────────────────────────────────────────────────

// GITHUB
// GitHub username to query. Set GITHUB_USERNAME in your shell profile to override.
// Must match the account that owns the GITHUB_PLAN_TOKEN (see copilot-billing SKILL.md).
// const USERNAME = process.env.GITHUB_USERNAME ?? "effidave";
// const CACHE_TTL_MS = 1 * 60 * 1_000; // 1 minute

// OPENROUTER
const USERNAME = process.env.GITHUB_USERNAME ?? "effidave";
const CACHE_TTL_MS = 1 * 60 * 1_000; // 1 minute

// ── module-level state ────────────────────────────────────────────────────────

let cache: BillingData | null = null;
let fetchState: "idle" | "fetching" | "error" = "idle";
let lastError: BillingFetchError | null = null;
let footerEnabled = true;

// Promise-based mutex so concurrent doFetch() calls de-duplicate cleanly (S4).
let inFlight: Promise<void> | null = null;

// Reference to the active footer's TUI handle so async fetches can trigger
// a re-render after updating the cache.
let tuiRef: { requestRender: () => void } | null = null;

// ── pure helpers ──────────────────────────────────────────────────────────────
// fmtTokens and isBillingFetchError live in ./helpers.ts so they can be unit-tested
// without pulling in the pi runtime imports above.

function isCacheStale(): boolean {
	// If we know there's no token, don't keep retrying on every completion.
	// The user must fix the token and then run /billing-refresh manually.
	if (lastError?.kind === "no_token") return false;
	return !cache || Date.now() - cache.fetchedAt > CACHE_TTL_MS;
}

// ── billing middle zone ───────────────────────────────────────────────────────

function buildBillingMiddle(theme: { fg: (color: string, text: string) => string }): string {
	const sep = theme.fg("muted", " · ");

	// First fetch in progress, nothing to show yet
	if (fetchState === "fetching" && !cache) {
		return theme.fg("accent", "💳") + " " + theme.fg("dim", "fetching…");
	}

	// No token — permanent state until user fixes env var + runs /billing-refresh
	if (lastError?.kind === "no_token" && !cache) {
		return theme.fg("accent", "💳") + " " + theme.fg("error", "no token set");
	}

	// API error with nothing cached
	if (fetchState === "error" && !cache) {
		return theme.fg("accent", "💳") + " " + theme.fg("error", "API error");
	}

	// No data at all (shouldn't normally happen, but be safe)
	if (!cache) {
		return theme.fg("accent", "💳") + " " + theme.fg("dim", "—");
	}

	// Countdown to next cache refresh
	const remainingMs = Math.max(0, CACHE_TTL_MS - (Date.now() - cache.fetchedAt));
	const mins = Math.floor(remainingMs / 60_000);
	const secs = Math.floor((remainingMs % 60_000) / 1_000);
	const countdownStr =
		remainingMs === 0 ? "↻ now" : `↻ ${mins}:${String(secs).padStart(2, "0")}`;
	// Flash warning colour in the last 30 seconds
	const countdownColour = remainingMs > 0 && remainingMs < 30_000 ? "warning" : "dim";

	const monthName = new Date(cache.year, cache.month - 1).toLocaleString("default", {
		month: "short",
	});

	const billedStr = theme.fg("accent", `💳 ${monthName} $${cache.monthlyBilled.toFixed(2)}`);
	const todayStr = theme.fg("dim", `today ${Math.round(cache.todayRequests)} req`);
	const countdownPart = theme.fg(countdownColour, countdownStr);
	// Append a small error badge when we have stale data from a failed refresh
	const errBadge = fetchState === "error" ? sep + theme.fg("error", "err") : "";

	return billedStr + sep + todayStr + sep + countdownPart + errBadge;
}

// ── fetch orchestration ───────────────────────────────────────────────────────

async function doFetch(): Promise<void> {
	// S4: Promise-based mutex — if a fetch is already in flight, join it.
	if (inFlight) return inFlight;

	inFlight = (async () => {
		fetchState = "fetching";
		tuiRef?.requestRender();

		try {
			const data = await fetchBillingData(USERNAME);
			cache = data;
			fetchState = "idle";
			lastError = null;
			writeLog(data).catch(() => {});
		} catch (err: unknown) {
			fetchState = "error";
			// B4: only assign if shape matches; otherwise tag as generic network error.
			lastError = isBillingFetchError(err)
				? err
				: { kind: "network", message: err instanceof Error ? err.message : String(err) };
		} finally {
			tuiRef?.requestRender();
			inFlight = null;
		}
	})();

	return inFlight;
}

// ── extension ─────────────────────────────────────────────────────────────────

export default function (pi: ExtensionAPI) {
	// installFooter is called from both session_start and /billing-footer toggle.
	// ExtensionCommandContext extends ExtensionContext so both work here.
	//
	// ctx is captured by closure and used inside render() to read session stats
	// (token counts, cost) and active model. Safe because pi reloads the extension
	// on every session switch, so each session always gets a fresh ctx.
	function installFooter(ctx: ExtensionContext): void {
		ctx.ui.setFooter((tui, theme, footerData) => {
			tuiRef = tui;

			// Tick every second so the countdown stays live without user interaction.
			// When the cache becomes stale (countdown hits zero) kick off a fresh
			// fetch automatically — doFetch() guards against concurrent calls.
			const ticker = setInterval(() => {
				if (isCacheStale() && fetchState === "idle") void doFetch();
				tui.requestRender();
			}, 1_000);
			// Re-render when the git branch changes (e.g. after a checkout)
			const unsub = footerData.onBranchChange(() => tui.requestRender());

			return {
				dispose() {
					clearInterval(ticker);
					unsub();
					tuiRef = null;
				},

				invalidate() {},

				render(width: number): string[] {
					// ── left: session token / cost stats ────────────────────────
					let input = 0;
					let output = 0;
					let sessionCost = 0;

					for (const e of ctx.sessionManager.getBranch()) {
						if (e.type === "message" && e.message.role === "assistant") {
							const m = e.message as AssistantMessage;
							input += m.usage?.input ?? 0;
							output += m.usage?.output ?? 0;
							sessionCost += m.usage?.cost?.total ?? 0;
						}
					}

					const left = theme.fg(
						"dim",
						`↑${fmtTokens(input)} ↓${fmtTokens(output)} $${sessionCost.toFixed(3)}`,
					);

					// ── right: extension statuses + model + git branch ──────────
					const branch = footerData.getGitBranch();
					// Extension status chips set via ctx.ui.setStatus() — render them
					// so extensions like role-switcher remain visible when this custom
					// footer replaces pi's built-in footer.
					const statuses = Array.from(footerData.getExtensionStatuses().values());
					const statusChips = statuses.length > 0 ? `${statuses.join(" ")} │ ` : "";
					const right =
						statusChips +
						theme.fg(
							"dim",
							`${ctx.model?.id ?? "no-model"}${branch ? ` (${branch})` : ""}`,
						);

					// ── middle: billing ──────────────────────────────────────────
					const middle = buildBillingMiddle(theme);

					// ── layout ───────────────────────────────────────────────────
					const lw = visibleWidth(left);
					const mw = visibleWidth(middle);
					const rw = visibleWidth(right);
					// slack = spare columns after placing all three zones.
					// < 4 means we can’t fit two readable gaps (2 chars each), so
					// drop to billing-only. Also handles negative slack (overflow).
					const slack = width - lw - mw - rw;

					if (slack < 4) {
						// Terminal too narrow — fall back to billing zone only
						return [truncateToWidth(middle, width)];
					}

					// Distribute slack evenly to centre the billing zone.
					const half = Math.floor(slack / 2);
					const gap1 = " ".repeat(Math.max(1, half));
					const gap2 = " ".repeat(Math.max(1, slack - half));

					return [truncateToWidth(left + gap1 + middle + gap2 + right, width)];
				},
			};
		});
	}

	// ── lifecycle events ──────────────────────────────────────────────────────

	pi.on("session_start", (event, ctx) => {
		// B3: reset stale state BEFORE installing the footer so the freshly
		// installed footer doesn't render leftover "fetching"/"no token" state
		// for the first tick after a reload.
		if (event.reason === "reload") {
			fetchState = "idle";
			lastError = null;
			inFlight = null;
		}

		// B2: restore sticky footerEnabled from session history.
		const entries = ctx.sessionManager.getEntries();
		const lastToggle = entries
			.filter(
				(e: { type: string; customType?: string }) =>
					e.type === "custom" && e.customType === "billing-footer-enabled",
			)
			.pop() as { data?: { enabled?: boolean } } | undefined;
		if (lastToggle?.data && typeof lastToggle.data.enabled === "boolean") {
			footerEnabled = lastToggle.data.enabled;
		}

		if (footerEnabled) installFooter(ctx);
		void doFetch();
	});

	pi.on("agent_end", (_event, _ctx) => {
		if (isCacheStale()) void doFetch();
	});

	// ── commands ──────────────────────────────────────────────────────────────

	pi.registerCommand("billing-footer", {
		description: "Toggle the billing footer on/off (sticky across sessions)",
		handler: async (_args, ctx) => {
			footerEnabled = !footerEnabled;
			// B2: persist so the toggle survives session switches and reloads.
			pi.appendEntry("billing-footer-enabled", { enabled: footerEnabled });
			if (footerEnabled) {
				installFooter(ctx);
				ctx.ui.notify("Billing footer enabled", "info");
			} else {
				ctx.ui.setFooter(undefined);
				ctx.ui.notify("Default footer restored", "info");
			}
		},
	});

	pi.registerCommand("billing-refresh", {
		description: "Force an immediate billing data refresh",
		handler: async (_args, ctx) => {
			// If a background fetch is already running, report that rather than
			// silently no-oping and then falsely reporting failure.
			if (fetchState === "fetching") {
				ctx.ui.notify("Refresh already in progress…", "info");
				return;
			}
			// Reset the no-token guard so the user can retry after fixing their env
			if (lastError?.kind === "no_token") lastError = null;
			ctx.ui.notify("Refreshing billing data…", "info");
			await doFetch();
			if (fetchState === "idle") {
				ctx.ui.notify("Billing data refreshed", "success");
			} else {
				ctx.ui.notify("Refresh failed — check GITHUB_PLAN_TOKEN", "error");
			}
		},
	});

	pi.registerCommand("billing-logs", {
		description: "Show the path to the per-day billing log files",
		handler: async (_args, ctx) => {
			ctx.ui.notify(`Billing logs: ${getLogsDir()}`, "info");
		},
	});
}
