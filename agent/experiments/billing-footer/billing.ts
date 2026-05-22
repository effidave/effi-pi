// billing.ts – GitHub API fetch logic for billing-footer extension
// Uses native Node.js fetch (no npm dependencies required).

export interface UsageItem {
	product: string;
	sku: string;
	model: string;
	unitType: string;
	pricePerUnit: number;
	grossQuantity: number;
	grossAmount: number;
	discountQuantity: number;
	discountAmount: number;
	netQuantity: number;
	netAmount: number;
}

export interface BillingResponse {
	timePeriod: { year: number; month: number; day?: number };
	user: string;
	usageItems: UsageItem[];
}

export interface BillingData {
	monthly: BillingResponse;
	daily: BillingResponse;
	fetchedAt: number;
	monthlyBilled: number; // sum(netAmount) for the month
	todayRequests: number; // sum(grossQuantity) for today
	month: number;
	year: number;
	day: number;
}

export type BillingFetchError =
	| { kind: "no_token" }
	| { kind: "auth"; status: number }
	| { kind: "not_found"; status: number }
	| { kind: "timeout" }
	| { kind: "network"; message: string };

// API endpoint: GET /users/{username}/settings/billing/premium_request/usage
// Auth: GITHUB_PLAN_TOKEN env var — fine-grained PAT with "Plan" read permission.
// See ~/.pi/agent/skills/copilot-billing/SKILL.md for token setup instructions.
const API_BASE = "https://api.github.com";
const TIMEOUT_MS = 10_000;

async function callApi(
	username: string,
	token: string,
	params: { month: number; year: number; day?: number },
): Promise<BillingResponse> {
	const qs = new URLSearchParams({
		month: String(params.month),
		year: String(params.year),
		...(params.day !== undefined ? { day: String(params.day) } : {}),
	});

	const url = `${API_BASE}/users/${encodeURIComponent(username)}/settings/billing/premium_request/usage?${qs}`;

	const controller = new AbortController();
	const timeout = setTimeout(() => controller.abort(), TIMEOUT_MS);

	try {
		const res = await fetch(url, {
			headers: {
				Authorization: `Bearer ${token}`,
				"X-GitHub-Api-Version": "2026-03-10",
				Accept: "application/vnd.github+json",
				"User-Agent": "pi-billing-footer/1.0",
			},
			signal: controller.signal,
		});

		clearTimeout(timeout);

		if (res.status === 401 || res.status === 403) {
			throw { kind: "auth", status: res.status } as BillingFetchError;
		}
		if (res.status === 404) {
			throw { kind: "not_found", status: res.status } as BillingFetchError;
		}
		if (!res.ok) {
			throw { kind: "network", message: `HTTP ${res.status}` } as BillingFetchError;
		}

		return (await res.json()) as BillingResponse;
	} catch (err: unknown) {
		clearTimeout(timeout);
		// Re-throw our own typed errors unchanged
		if (err !== null && typeof err === "object" && "kind" in err) throw err;
		if (err instanceof Error && err.name === "AbortError") {
			throw { kind: "timeout" } as BillingFetchError;
		}
		throw {
			kind: "network",
			message: err instanceof Error ? err.message : String(err),
		} as BillingFetchError;
	}
}

export async function fetchBillingData(username: string): Promise<BillingData> {
	const token = process.env.GITHUB_PLAN_TOKEN;
	if (!token) throw { kind: "no_token" } as BillingFetchError;

	const now = new Date();
	const month = now.getMonth() + 1;
	const year = now.getFullYear();
	const day = now.getDate();

	// Fetch monthly aggregate and today's breakdown in parallel.
	// If today's daily call returns 404 (no data yet), fall back to empty.
	const [monthlyResult, dailyResult] = await Promise.allSettled([
		callApi(username, token, { month, year }),
		callApi(username, token, { month, year, day }),
	]);

	if (monthlyResult.status === "rejected") throw monthlyResult.reason;

	const monthly = monthlyResult.value;
	const daily: BillingResponse =
		dailyResult.status === "fulfilled"
			? dailyResult.value
			: { timePeriod: { year, month, day }, user: username, usageItems: [] };

	const monthlyBilled = (monthly.usageItems ?? []).reduce(
		(sum, item) => sum + (item.netAmount ?? 0),
		0,
	);
	const todayRequests = (daily.usageItems ?? []).reduce(
		(sum, item) => sum + (item.grossQuantity ?? 0),
		0,
	);

	return {
		monthly,
		daily,
		fetchedAt: Date.now(),
		monthlyBilled,
		todayRequests,
		month,
		year,
		day,
	};
}
