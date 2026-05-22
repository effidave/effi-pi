# MHP / DAL Inventory — pi-log-analyst

This file enumerates every harness element in the extension and assigns it a
DAL (Decreasing Autonomy Labelling) level per the Minimal Harness Principles
at `~/.pi/minimal-harness-principles.md`.

## Inventory (post-purge)

A previous version of this extension carried Good-practice items
(`promptGuidelines` arrays on each tool, two `registerCommand` handlers that
injected `customType` messages into the next agent turn, and their
companion `registerMessageRenderer` blocks). The MHP rubric was tightened to
require every Good-practice / Rules element to cite *verifiable* evidence
(a real session-log file:line) for its observed failure. None of those
items had such evidence — the failure narratives previously committed were
fabricated by the writer. Per the rubric's "MUST be removed" clause, they
were deleted rather than retained with hypothetical justifications.

What remains is a minimal, purely-additive harness:

| # | Element                                                      | File / Line          | DAL  | Behavioural ask                                                  |
|---|--------------------------------------------------------------|----------------------|------|------------------------------------------------------------------|
| 1 | `registerFlag("log-analyst-severity")` description           | `index.ts` ~135      | FYI  | None — operator-facing CLI help.                                |
| 2 | `registerFlag("log-analyst-auto-analyse")` description       | `index.ts` ~141      | FYI  | None — operator-facing CLI help.                                |
| 3 | `registerFlag("log-analyst-disabled-signals")` description   | `index.ts` ~147      | FYI  | None — operator-facing CLI help.                                |
| 4 | `registerFlag("log-analyst-extra-productive-tools")` desc.   | `index.ts` ~153      | FYI  | None — operator-facing CLI help.                                |
| 5 | `analyse_session_log` `description` + `promptSnippet`        | `index.ts` ~169–177  | FYI  | Capability disclosure only.                                     |
| 6 | `list_sessions` `description` + `promptSnippet`              | `index.ts` ~310–316  | FYI  | Capability disclosure only.                                     |
| 7 | `extract_reasoning_traces` `description` + `promptSnippet`   | `index.ts` ~439–447  | FYI  | Capability disclosure only.                                     |

## No Good-practice or Rules items remain

Per MHP §5 (minimal harness) and the autonomy-first principle, an
intervention without evidence of an observed failure is an unjustified
constraint and should not exist. The deleted items can be reintroduced at
Good practice when at least one verifiable session-log reference is
available to attribute the failure to.

## Re-introduction protocol

When you want to add a `promptGuidelines` entry, a `registerCommand`, or
any other element that imposes a behavioural ask on the agent:

1. Identify a concrete observed failure in a real session log
   (`~/.pi/agent/sessions/...jsonl`) — note the file path and the entry id
   or line number where the failure is visible.
2. Add the element with a DAL comment that cites that evidence in the form
   `evidence: <path>.jsonl:<line>` (or `entry-id <id>`).
3. Add a downgrade condition: under what change would the element become
   unnecessary?
4. Append a row to this table.

If no such evidence exists, do not add the element. A short, sharp, minimal
harness is the goal.

## What this extension still does

- Exposes three additive read-only tools (`analyse_session_log`,
  `list_sessions`, `extract_reasoning_traces`) and four CLI flags. These
  give the operator and the agent the *capability* to inspect session logs
  without imposing any behavioural ask.
- Tool descriptions and `promptSnippet`s announce what the tools do — the
  thinnest possible disclosure that satisfies the Awareness and Capability
  Principle.
- No event handlers, no `before_agent_start` injections, no gating, no
  mandatory commands.
