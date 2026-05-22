/**
 * findings.test.ts — Tests for findings file write/parse round-trip.
 */

import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { describe, it, before, after } from "node:test";
import assert from "node:assert/strict";
import { parseFindings, writeFindings, type FindingsFrontmatter } from "../findings.ts";

describe("findings round-trip", () => {
  let tmpDir: string;

  before(() => {
    tmpDir = join(tmpdir(), `outcomes-findings-test-${Date.now()}`);
    mkdirSync(tmpDir, { recursive: true });
  });

  after(() => {
    rmSync(tmpDir, { recursive: true, force: true });
  });

  it("writes and reads back a satisfied verdict with no criteria", () => {
    const path = join(tmpDir, "findings_0.md");
    const fm: FindingsFrontmatter = {
      verdict: "satisfied",
      iteration: 0,
      criteria_results: [],
    };
    writeFindings(path, fm, "Coverage 7/7. All good.");
    const parsed = parseFindings(path);
    assert.equal(parsed.frontmatter.verdict, "satisfied");
    assert.equal(parsed.frontmatter.iteration, 0);
    assert.deepEqual(parsed.frontmatter.criteria_results, []);
    assert.ok(parsed.body.includes("Coverage 7/7"));
  });

  it("writes and reads back a needs_revision verdict with criteria", () => {
    const path = join(tmpDir, "findings_1.md");
    const fm: FindingsFrontmatter = {
      verdict: "needs_revision",
      iteration: 1,
      criteria_results: [
        { id: "demand_charges", status: "needs_revision", feedback: "No $/kW figure found." },
        { id: "capex_range", status: "satisfied" },
      ],
    };
    writeFindings(path, fm, "Coverage 6/7.");
    const parsed = parseFindings(path);
    assert.equal(parsed.frontmatter.verdict, "needs_revision");
    assert.equal(parsed.frontmatter.iteration, 1);
    assert.equal(parsed.frontmatter.criteria_results.length, 2);
    assert.equal(parsed.frontmatter.criteria_results[0]?.id, "demand_charges");
    assert.equal(parsed.frontmatter.criteria_results[0]?.status, "needs_revision");
    assert.equal(parsed.frontmatter.criteria_results[0]?.feedback, "No $/kW figure found.");
    assert.equal(parsed.frontmatter.criteria_results[1]?.id, "capex_range");
    assert.equal(parsed.frontmatter.criteria_results[1]?.status, "satisfied");
    assert.equal(parsed.frontmatter.criteria_results[1]?.feedback, undefined);
  });

  it("throws when file does not exist", () => {
    assert.throws(
      () => parseFindings(join(tmpDir, "nonexistent.md")),
      /not found/
    );
  });

  it("throws when frontmatter is missing", () => {
    const path = join(tmpDir, "no-fm.md");
    writeFileSync(path, "Just prose, no frontmatter.", "utf-8");
    assert.throws(
      () => parseFindings(path),
      /frontmatter/i
    );
  });

  it("throws when verdict field is missing", () => {
    const path = join(tmpDir, "missing-verdict.md");
    writeFileSync(path, "---\niteration: 0\ncriteria_results: []\n---\nbody\n", "utf-8");
    assert.throws(
      () => parseFindings(path),
      /verdict/i
    );
  });

  it("throws when iteration field is missing", () => {
    const path = join(tmpDir, "missing-iter.md");
    writeFileSync(path, "---\nverdict: satisfied\ncriteria_results: []\n---\nbody\n", "utf-8");
    assert.throws(
      () => parseFindings(path),
      /iteration/i
    );
  });

  it("handles feedback with quotes and special characters", () => {
    const path = join(tmpDir, "findings-quotes.md");
    const fm: FindingsFrontmatter = {
      verdict: "needs_revision",
      iteration: 2,
      criteria_results: [
        { id: "citation_check", status: "needs_revision", feedback: 'URL returns a 403 "bot block" error.' },
      ],
    };
    writeFindings(path, fm, "Coverage 5/6.");
    const parsed = parseFindings(path);
    assert.ok(parsed.frontmatter.criteria_results[0]?.feedback?.includes("403"));
  });
});
