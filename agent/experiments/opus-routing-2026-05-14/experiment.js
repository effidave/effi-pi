#!/usr/bin/env node
// experiment.js — opus-to-opus invocation routing study.
//
// Sends 10 minimal prompts to "another opus session" via 5 distinct methods
// (each method ×2 variants: with/without explicit --model), spaced 10 minutes
// apart. Polls GitHub Copilot premium-request billing every 60 seconds for the
// duration plus a 15-minute trailing window to catch delayed billing posts.
//
// All output goes to ./logs/<startTime>/{events.jsonl, raw/, summary.md}.
// events.jsonl is the single source of truth — one JSON object per line.

import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

// ── config ─────────────────────────────────────────────────────────────────
const USERNAME       = process.env.GITHUB_USERNAME || "effidave";
const POLL_INTERVAL  = 60 * 1000;            // 1 minute
const INVOKE_INTERVAL = 10 * 60 * 1000;      // 10 minutes
const TRAIL_MINUTES  = 15;                   // poll for 15 min after last invoke
const N_INVOKES      = 10;
const PROMPT         = "Reply with the single word PONG and nothing else.";
const SUBPROC_TIMEOUT_MS = 90 * 1000;        // each pi -p call

// ── methods ────────────────────────────────────────────────────────────────
// Each method is a function that takes (variant: "A"|"B") and returns the
// argv array for `pi`. Variant A appends --model claude-opus-4.7 explicitly,
// variant B omits the flag (default model resolution).
const COMMON = ["-p", PROMPT, "--no-tools"];

function withModel(args, variant) {
  return variant === "A" ? [...args, "--model", "claude-opus-4.7"] : args;
}

const METHODS = {
  M1: (v) => withModel([...COMMON], v),
  M2: (v) => withModel(
    [...COMMON, "--no-session", "--no-extensions", "--no-skills",
     "--no-context-files", "--no-prompt-templates"], v),
  M3: (v) => withModel([...COMMON, "--continue"], v),
  M4: (v) => withModel([...COMMON, "--mode", "json"], v),
  M5: (v) => withModel([...COMMON, "--thinking", "high"], v),
};

// ── filesystem setup ───────────────────────────────────────────────────────
const startedAt = new Date();
const stamp = startedAt.toISOString().replace(/[:.]/g, "-");
const runDir = path.join(__dirname, "logs", stamp);
const rawDir = path.join(runDir, "raw");
fs.mkdirSync(rawDir, { recursive: true });

const eventsPath = path.join(runDir, "events.jsonl");
const planPath   = path.join(runDir, "plan.json");
const summaryPath = path.join(runDir, "summary.md");

function logEvent(obj) {
  const line = JSON.stringify({ t: new Date().toISOString(), ...obj });
  fs.appendFileSync(eventsPath, line + "\n");
}

// ── billing fetch ──────────────────────────────────────────────────────────
async function fetchBilling() {
  const token = process.env.GITHUB_PLAN_TOKEN;
  if (!token) throw new Error("GITHUB_PLAN_TOKEN not set");

  const now = new Date();
  const month = now.getMonth() + 1;
  const year  = now.getFullYear();
  const day   = now.getDate();

  const headers = {
    Authorization: `Bearer ${token}`,
    "X-GitHub-Api-Version": "2026-03-10",
    Accept: "application/vnd.github+json",
    "User-Agent": "pi-opus-routing-experiment/1.0",
  };

  async function call(qs) {
    const url = `https://api.github.com/users/${encodeURIComponent(USERNAME)}/settings/billing/premium_request/usage?${qs}`;
    const ctl = new AbortController();
    const to = setTimeout(() => ctl.abort(), 10_000);
    try {
      const res = await fetch(url, { headers, signal: ctl.signal });
      clearTimeout(to);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    } finally { clearTimeout(to); }
  }

  const [monthly, daily] = await Promise.allSettled([
    call(`month=${month}&year=${year}`),
    call(`month=${month}&year=${year}&day=${day}`),
  ]);

  const m = monthly.status === "fulfilled" ? monthly.value : { usageItems: [] };
  const d = daily.status   === "fulfilled" ? daily.value   : { usageItems: [] };

  const sum = (items, key) => (items ?? []).reduce((s, x) => s + (x[key] ?? 0), 0);
  const filterOpus = (items) => (items ?? []).filter((x) =>
    /opus/i.test(x.model ?? "") || /opus/i.test(x.sku ?? ""));
  const filterOpus47 = (items) => (items ?? []).filter((x) =>
    /opus.?4\.?7/i.test(x.model ?? ""));

  return {
    month, year, day,
    monthly_total_requests : sum(m.usageItems, "grossQuantity"),
    monthly_total_billed   : sum(m.usageItems, "netAmount"),
    monthly_opus_requests  : sum(filterOpus(m.usageItems), "grossQuantity"),
    monthly_opus47_requests: sum(filterOpus47(m.usageItems), "grossQuantity"),
    monthly_opus_billed    : sum(filterOpus(m.usageItems),  "netAmount"),
    today_total_requests   : sum(d.usageItems, "grossQuantity"),
    today_opus_requests    : sum(filterOpus(d.usageItems), "grossQuantity"),
    today_opus47_requests  : sum(filterOpus47(d.usageItems), "grossQuantity"),
    today_total_billed     : sum(d.usageItems, "netAmount"),
    monthly_fetch_ok: monthly.status === "fulfilled",
    daily_fetch_ok:   daily.status   === "fulfilled",
  };
}

// ── subprocess invocation ──────────────────────────────────────────────────
function runPi(slot, method, variant) {
  return new Promise((resolve) => {
    const args = METHODS[method](variant);
    const cmd = `pi ${args.join(" ")}`;
    const startedAt = Date.now();
    logEvent({
      kind: "invoke_start", slot, method, variant,
      explicit_model: variant === "A", cmd,
    });

    const child = spawn("pi", args, {
      shell: true, windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      env: process.env,
    });

    let stdout = "";
    let stderr = "";
    let timedOut = false;
    const killer = setTimeout(() => {
      timedOut = true;
      try { child.kill("SIGKILL"); } catch {}
    }, SUBPROC_TIMEOUT_MS);

    child.stdout.on("data", (b) => { stdout += b.toString(); });
    child.stderr.on("data", (b) => { stderr += b.toString(); });
    child.on("close", (code) => {
      clearTimeout(killer);
      const dur = Date.now() - startedAt;
      const stdoutFile = path.join(rawDir, `slot${String(slot).padStart(2,"0")}_${method}${variant}.stdout.txt`);
      const stderrFile = path.join(rawDir, `slot${String(slot).padStart(2,"0")}_${method}${variant}.stderr.txt`);
      fs.writeFileSync(stdoutFile, stdout);
      fs.writeFileSync(stderrFile, stderr);
      logEvent({
        kind: "invoke_end", slot, method, variant,
        exit_code: code, timed_out: timedOut, duration_ms: dur,
        stdout_chars: stdout.length, stderr_chars: stderr.length,
        stdout_preview: stdout.slice(0, 200).replace(/\s+/g, " ").trim(),
        stderr_preview: stderr.slice(0, 200).replace(/\s+/g, " ").trim(),
      });
      resolve();
    });
  });
}

// ── plan: randomized order of 10 (method,variant) slots ───────────────────
function buildPlan() {
  const slots = [];
  for (const m of Object.keys(METHODS)) {
    for (const v of ["A", "B"]) slots.push({ method: m, variant: v });
  }
  // Fisher-Yates
  for (let i = slots.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [slots[i], slots[j]] = [slots[j], slots[i]];
  }
  return slots.map((s, i) => ({ slot: i + 1, ...s }));
}

// ── poller ─────────────────────────────────────────────────────────────────
let baseline = null;
let pollSeq = 0;
async function poll(kind = "poll") {
  pollSeq += 1;
  try {
    const b = await fetchBilling();
    const ev = { kind, seq: pollSeq, ...b };
    if (baseline) {
      ev.delta_monthly_total_requests   = b.monthly_total_requests   - baseline.monthly_total_requests;
      ev.delta_monthly_opus_requests    = b.monthly_opus_requests    - baseline.monthly_opus_requests;
      ev.delta_monthly_opus47_requests  = b.monthly_opus47_requests  - baseline.monthly_opus47_requests;
      ev.delta_monthly_opus_billed      = +(b.monthly_opus_billed    - baseline.monthly_opus_billed).toFixed(4);
      ev.delta_today_total_requests     = b.today_total_requests     - baseline.today_total_requests;
      ev.delta_today_opus_requests      = b.today_opus_requests      - baseline.today_opus_requests;
      ev.delta_today_opus47_requests    = b.today_opus47_requests    - baseline.today_opus47_requests;
    }
    logEvent(ev);
    return b;
  } catch (err) {
    logEvent({ kind: "poll_error", seq: pollSeq, error: String(err) });
    return null;
  }
}

// ── summary ────────────────────────────────────────────────────────────────
function buildSummary(plan) {
  const events = fs.readFileSync(eventsPath, "utf8").trim().split("\n").map((l) => JSON.parse(l));
  const polls = events.filter((e) => e.kind === "poll" || e.kind === "baseline" || e.kind === "final");
  const invokes = events.filter((e) => e.kind === "invoke_end");

  const lines = [];
  lines.push(`# Opus routing experiment — ${stamp}`);
  lines.push("");
  lines.push(`- Started: ${startedAt.toISOString()}`);
  lines.push(`- Ended:   ${new Date().toISOString()}`);
  lines.push(`- Username: ${USERNAME}`);
  lines.push(`- Prompt:   "${PROMPT}"`);
  lines.push("");
  lines.push("## Plan (execution order)");
  lines.push("");
  lines.push("| Slot | Method | Variant | --model flag | Description |");
  lines.push("|------|--------|---------|--------------|-------------|");
  const desc = {
    M1: "vanilla `pi -p`",
    M2: "minimal pi runtime (no session/ext/skills/ctx/templates)",
    M3: "`--continue` last session",
    M4: "`--mode json` output",
    M5: "`--thinking high`",
  };
  for (const s of plan) {
    lines.push(`| ${s.slot} | ${s.method} | ${s.variant} | ${s.variant === "A" ? "claude-opus-4.7" : "(default)"} | ${desc[s.method]} |`);
  }
  lines.push("");
  lines.push("## Per-invocation billing impact");
  lines.push("");
  lines.push("Δ values are computed as (poll immediately after invoke) − (poll immediately before invoke).");
  lines.push("");
  lines.push("| Slot | Method | Variant | exit | dur (s) | Δ today opus req | Δ today opus4.7 req | Δ today total req | Δ monthly opus billed |");
  lines.push("|------|--------|---------|------|---------|------------------|---------------------|-------------------|----------------------|");

  for (const inv of invokes) {
    const tInvEnd = new Date(inv.t).getTime();
    // poll immediately before invoke_start, immediately after invoke_end
    const startEv = events.find((e) => e.kind === "invoke_start" && e.slot === inv.slot);
    const tInvStart = new Date(startEv.t).getTime();
    const before = [...polls].reverse().find((p) => new Date(p.t).getTime() <= tInvStart);
    const after  = polls.find((p) => new Date(p.t).getTime() >= tInvEnd);
    const d = (k) => (before && after) ? (after[k] ?? 0) - (before[k] ?? 0) : "?";
    const dBilled = (before && after) ? +((after.monthly_opus_billed ?? 0) - (before.monthly_opus_billed ?? 0)).toFixed(4) : "?";
    lines.push(`| ${inv.slot} | ${inv.method} | ${inv.variant} | ${inv.exit_code}${inv.timed_out?" (TO)":""} | ${(inv.duration_ms/1000).toFixed(1)} | ${d("today_opus_requests")} | ${d("today_opus47_requests")} | ${d("today_total_requests")} | ${dBilled} |`);
  }

  lines.push("");
  lines.push("## Aggregate by method+variant");
  lines.push("");
  lines.push("| Method | Variant | n | Σ Δ today opus req | Σ Δ today total req | Σ Δ monthly opus billed |");
  lines.push("|--------|---------|---|--------------------|---------------------|--------------------------|");

  const groups = {};
  for (const inv of invokes) {
    const key = `${inv.method}.${inv.variant}`;
    groups[key] ||= { n: 0, opus: 0, total: 0, billed: 0, method: inv.method, variant: inv.variant };
    const tInvEnd   = new Date(inv.t).getTime();
    const startEv   = events.find((e) => e.kind === "invoke_start" && e.slot === inv.slot);
    const tInvStart = new Date(startEv.t).getTime();
    const before = [...polls].reverse().find((p) => new Date(p.t).getTime() <= tInvStart);
    const after  = polls.find((p) => new Date(p.t).getTime() >= tInvEnd);
    if (before && after) {
      groups[key].n += 1;
      groups[key].opus  += (after.today_opus_requests  ?? 0) - (before.today_opus_requests  ?? 0);
      groups[key].total += (after.today_total_requests ?? 0) - (before.today_total_requests ?? 0);
      groups[key].billed += (after.monthly_opus_billed ?? 0) - (before.monthly_opus_billed ?? 0);
    }
  }
  for (const k of Object.keys(groups).sort()) {
    const g = groups[k];
    lines.push(`| ${g.method} | ${g.variant} | ${g.n} | ${g.opus.toFixed(2)} | ${g.total.toFixed(2)} | ${g.billed.toFixed(4)} |`);
  }

  lines.push("");
  lines.push("## Notes");
  lines.push("");
  lines.push("- Δ today opus req captures all SKUs whose model name matches /opus/i.");
  lines.push("- Δ today opus4.7 req narrows to /opus.?4\\.?7/i.");
  lines.push("- The 1-minute poll cadence means a request that posts >1 min after invoke_end will still be captured by a later poll, but the per-row Δ uses the *immediate* next poll. Check `events.jsonl` for the full timeline if a method appears to log nothing.");
  lines.push("- Variant A explicitly passes `--model claude-opus-4.7`; variant B omits the flag (default for this user already resolves to opus-4.7).");

  fs.writeFileSync(summaryPath, lines.join("\n"));
}

// ── main ───────────────────────────────────────────────────────────────────
async function main() {
  const plan = buildPlan();
  fs.writeFileSync(planPath, JSON.stringify({ startedAt: startedAt.toISOString(), plan }, null, 2));
  logEvent({ kind: "run_start", startedAt: startedAt.toISOString(), n_invokes: N_INVOKES,
             poll_interval_ms: POLL_INTERVAL, invoke_interval_ms: INVOKE_INTERVAL,
             trail_minutes: TRAIL_MINUTES, plan });

  // Baseline poll
  const b = await fetchBilling();
  baseline = b;
  logEvent({ kind: "baseline", ...b });

  // Start poller
  const pollTimer = setInterval(() => { poll().catch(() => {}); }, POLL_INTERVAL);

  // Schedule invocations
  // Slot 1 fires at t = INVOKE_INTERVAL, slot 2 at 2×, ..., slot 10 at 10×.
  // Total active duration: 10 × 10 = 100 minutes, then trail TRAIL_MINUTES.
  for (let i = 0; i < plan.length; i++) {
    await new Promise((r) => setTimeout(r, INVOKE_INTERVAL));
    const s = plan[i];
    await runPi(s.slot, s.method, s.variant);
    // Immediate post-invoke poll (in addition to the 60s cadence) so the
    // summary's "next poll after invoke" is tight.
    await poll("post_invoke_poll");
  }

  // Trailing window
  logEvent({ kind: "trail_start", minutes: TRAIL_MINUTES });
  await new Promise((r) => setTimeout(r, TRAIL_MINUTES * 60 * 1000));

  clearInterval(pollTimer);
  const finalB = await fetchBilling();
  const ev = { kind: "final", ...finalB };
  if (baseline) {
    ev.delta_monthly_total_requests  = finalB.monthly_total_requests  - baseline.monthly_total_requests;
    ev.delta_monthly_opus_requests   = finalB.monthly_opus_requests   - baseline.monthly_opus_requests;
    ev.delta_monthly_opus47_requests = finalB.monthly_opus47_requests - baseline.monthly_opus47_requests;
    ev.delta_today_total_requests    = finalB.today_total_requests    - baseline.today_total_requests;
    ev.delta_today_opus_requests     = finalB.today_opus_requests     - baseline.today_opus_requests;
    ev.delta_today_opus47_requests   = finalB.today_opus47_requests   - baseline.today_opus47_requests;
  }
  logEvent(ev);

  buildSummary(plan);
  logEvent({ kind: "run_end" });
}

main().catch((err) => {
  logEvent({ kind: "fatal", error: String(err), stack: err?.stack });
  process.exit(1);
});
