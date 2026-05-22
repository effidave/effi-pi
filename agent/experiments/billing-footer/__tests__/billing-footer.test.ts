/**
 * Pure-helper tests for billing-footer.
 *
 * Run: node --test --experimental-strip-types __tests__/billing-footer.test.ts
 *
 * Note: this imports from index.ts, which imports pi extension types.
 * The TS strip-types loader handles the type-only imports at runtime.
 * If this fails to load in your environment, run via tsx instead:
 *   npx tsx --test __tests__/billing-footer.test.ts
 */

import { describe, it } from "node:test";
import assert from "node:assert/strict";

import { fmtTokens, isBillingFetchError } from "../helpers.ts";

describe("fmtTokens", () => {
	it("returns plain integer for < 1000", () => {
		assert.equal(fmtTokens(0), "0");
		assert.equal(fmtTokens(1), "1");
		assert.equal(fmtTokens(999), "999");
	});

	it("formats thousands with k suffix and 1 decimal", () => {
		assert.equal(fmtTokens(1_000), "1.0k");
		assert.equal(fmtTokens(1_500), "1.5k");
		assert.equal(fmtTokens(12_100), "12.1k");
		assert.equal(fmtTokens(48_200), "48.2k");
	});

	it("handles large numbers", () => {
		assert.equal(fmtTokens(1_234_567), "1234.6k");
	});
});

describe("isBillingFetchError", () => {
	it("accepts a valid error shape", () => {
		assert.equal(isBillingFetchError({ kind: "no_token" }), true);
		assert.equal(isBillingFetchError({ kind: "auth", status: 401 }), true);
		assert.equal(isBillingFetchError({ kind: "network", message: "ECONNRESET" }), true);
	});

	it("rejects unrelated objects and primitives", () => {
		assert.equal(isBillingFetchError(null), false);
		assert.equal(isBillingFetchError(undefined), false);
		assert.equal(isBillingFetchError("oops"), false);
		assert.equal(isBillingFetchError(new Error("boom")), false);
		assert.equal(isBillingFetchError({}), false);
		assert.equal(isBillingFetchError({ kind: 42 }), false);
		assert.equal(isBillingFetchError({ message: "no kind here" }), false);
	});
});
