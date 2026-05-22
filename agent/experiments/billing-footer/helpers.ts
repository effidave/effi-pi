// helpers.ts \u2013 pure-function helpers, no pi runtime imports, testable standalone.

import type { BillingFetchError } from "./billing.js";

export function isBillingFetchError(e: unknown): e is BillingFetchError {
	return (
		e !== null &&
		typeof e === "object" &&
		"kind" in e &&
		typeof (e as { kind: unknown }).kind === "string"
	);
}

export function fmtTokens(n: number): string {
	return n < 1_000 ? String(n) : `${(n / 1_000).toFixed(1)}k`;
}
