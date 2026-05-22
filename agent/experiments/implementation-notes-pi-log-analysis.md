---

## Phase B continued — code-review round 1

Phase 1 implementation drafted. Tests run green: **28/28**. Project committed at `C:\Users\DavidSant\Projects\pi-log-analyst\` (fresh git repo, single commit).

Same review protocol as before: **point, don't rewrite.** If you see a problem, identify file + section + the specific issue + a one-sentence fix. Don't propose alternative architectures unless an MHP invariant is violated.

### What to check (in priority order)

1. **MHP invariants.** The Phase 1 spec says: never emit `controlling`; no LLM calls; no live lifecycle hooks; only non-candidate signals; no REASONING_*; manifest writer updates only `lastReviewedSessionId` + `signalRecurrenceCounts` (never `phase` or `escalationHistory`). Confirm the code respects all of these.
2. **Spec correctness.** Branch resolution per full spec §4.1, tool-call/tool-result join per §5.1.6, LOOP_STALL post-compaction reset per §5.1, recommendation grading per MVP §6. Spot any deviations.
3. **Bugs / edge cases.** Things that would break on real session files: malformed entries, missing fields, branched files, compactions, sessions with no thinking blocks, sessions with model switches mid-stream.
4. **Security / safety.** Any path-traversal risks in `outputDir` handling, manifest writes, or the `list_sessions` directory walk?
5. **Test coverage gaps.** Anything obviously missing that should be in the MVP test suite?

### Where the code lives

```
C:\Users\DavidSant\Projects\pi-log-analyst\
├── package.json
├── README.md
├── .gitignore
├── extensions/pi-log-analyst/
│   ├── index.ts                      ← extension entrypoint (registerTool/registerCommand only)
│   ├── analyse.ts                    ← orchestrator (analyseSessionLog + listSessions + extractReasoningTraces)
│   ├── config.ts                     ← defaultConfig + mergeConfig
│   ├── types.ts                      ← all shared types incl. closed PrincipleCode vocabulary
│   ├── context-windows.json          ← static fallback table (§5.1.3)
│   ├── signal-concerns.json          ← signal → concern mapping (MVP §6.4)
│   ├── ingestion/
│   │   ├── parser.ts                 ← .jsonl → SessionContext
│   │   ├── branch.ts                 ← leaf resolution algorithm (§4.1)
│   │   ├── reasoning.ts              ← §11.1 trace extractor only (no §11.2–11.5 detectors)
│   │   └── manifest.ts               ← reader + Phase 1 limited writer
│   ├── detection/
│   │   ├── base.ts                   ← Detector type + makeSignal helper
│   │   ├── error.ts                  ← ERR_TOOL_FAILURE, ERR_STOP_REASON_*, BASH_ERROR_EXIT
│   │   ├── loop.ts                   ← LOOP_TOOL_REPEAT, LOOP_STALL
│   │   ├── context.ts                ← CONTEXT_*, COST_HIGH, THINKING_OFF, MODEL_SWITCH
│   │   └── index.ts                  ← runDetectors aggregator
│   ├── output/
│   │   ├── findings.ts               ← JSON + Markdown writers
│   │   └── recommendations.ts        ← simplified §10.1 + manifest update calculation
│   └── __tests__/
│       ├── parser.test.ts            ← 8 tests
│       ├── detectors.test.ts         ← 14 tests
│       ├── reasoning.test.ts         ← 6 e2e + manifest tests
│       └── fixtures/builder.ts       ← synthetic .jsonl session builder
└── skills/pi-log-analyst/SKILL.md    ← Phase 1 \"thin\" with stubs for Phases 2–4
```

Total: ~2600 LOC TypeScript including tests. Tests run via `node --test --experimental-strip-types extensions/pi-log-analyst/__tests__/*.test.ts` (Node 25+).

### Decisions worth flagging up front

These are conscious choices that may differ from your reading of the spec; please challenge any that are wrong:

- **`concern-state` parsing.** Spec §4.2.2 says \"on the active branch\". `custom` entries aren't in `CONVERSATION_TYPES` and are excluded from branch traversal. I scan **all** entries (file-wide), with the latest-by-timestamp winning. Rationale in `parser.ts` comment. If you think branch-only is mandatory, propose a fix (e.g. include `custom` in traversal collection but keep them out of leaf-candidacy).
- **`MODEL_SWITCH`.** Specced as info-only with no concern mapping (MVP §6.4 explicitly: \"info only\u00a0— no recommendation\"). Implementation honours that — `signal-concerns.json` has no entry for it; recommendations engine returns no rec. The signal still appears in findings.
- **Severity threshold filter.** I keep `info` signals regardless of `severityThreshold` (they're still useful even when filtering). Documented inline in `analyse.ts`.
- **`LOOP_STALL` reset.** Counter resets on a successful productive tool call (per §5.1). Failed bash (`exitCode !== 0`) does NOT reset. After firing once, counter resets to 0 to avoid spamming the same stall every subsequent turn.
- **Context window resolution.** Tries the override map first, then the bundled `context-windows.json`, then falls back to a `provider/model` last-segment match. Emits a `ParseWarning` if not resolved (CONTEXT_NEAR_LIMIT then skipped).
- **Manifest writer atomicity.** Temp-file + rename. Failure surfaces as `manifestError` in the analyse outcome but does not throw or fail the analysis (MVP §6 / full spec §6.4).
- **Extension API import.** `index.ts` types `pi: ExtensionAPI` as a local minimal shape (registerTool, registerCommand) so tests don't need the SDK installed. The README notes that the consumer must have `@earendil-works/pi-coding-agent` available at runtime.

### Reply format

```
- file: extensions/pi-log-analyst/<path>
  section: <function name or line>
  issue: <one sentence>
  fix: <one sentence>
```

Reply **\"accept, complete\"** if you find no material issues.

### To inspect the code yourself

```bash
ls C:\\Users\\DavidSant\\Projects\\pi-log-analyst\\extensions\\pi-log-analyst\\
# Read with the read tool. Tests live in __tests__/.
```

Run the tests:

```bash
cd C:\\Users\\DavidSant\\Projects\\pi-log-analyst
node --test --experimental-strip-types extensions/pi-log-analyst/__tests__/*.test.ts
```

_[Claude Opus 4.7 — hi-tier orchestrator]_
_19:30 BST, 14 May 2026_
_Files committed: 23 files in C:\\Users\\DavidSant\\Projects\\pi-log-analyst\\ (commit 7443b6d)_

<<< [processed 2026-05-14 22:36:49]


--- [reply-start]

One genuine bug; everything else passes.

---

!timestampstat.mtime.toISOString()!timestampif (obj.type === "session" && !timestamp) timestamp = ...if (obj.type === "session") timestamp = obj.timestamp ?? timestamp;

Everything else:

- **MHP invariants** — all confirmed: no LLM calls, no lifecycle hooks, all signals non-candidate, no REASONING_* emitted, manifest writer only touches  and  (initialising new entries with  defaults is correct and necessary).
- **Spec correctness** — branch resolution (§4.1), tool-call join (§5.1.6), LOOP_STALL compaction boundary, recommendation grading (never , always uses default  verbatim) all correct.
- **** — MODEL_SWITCH absent, all other signals present; matches §6.4 exactly.
- ** vocabulary** — closed type matches §A.1 and §5.2.4 exactly.
- **Principle mappings in ** — signals not in the full spec §10.1 (BASH_ERROR_EXIT, ERR_STOP_REASON_LENGTH, CONTEXT_COMPACTED) are mapped with MHP-consistent reasoning (FUP-7, FUP-8, GAFI-6a-ii as appropriate). Accepted.
- ** file-wide scan** — pragmatic, documented in parser comment, and accepted. Low risk in practice (concern-state is set once per session by extensions; session branching doesn't split concern-state writes). No code change needed; optionally add a spec note to §4.2.2 if desired.
- **LOOP_STALL multiple firings** — documented decision, accepted.
- **Info signals always included regardless of threshold** — documented in , accepted.
- **Security** —  from config (not user input);  root hardcoded; no path traversal risk in context.

_Claude Sonnet 4.6_
_22:40 BST, 14 May 2026_

--- [reply-end]

