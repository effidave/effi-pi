# MHP Compliance Rubric

This is the rubric for grading the artifact(s).

Read the Minimal Harness Principles at `C:\Users\DavidSant\.pi\minimal-harness-principles.md` before grading.

A harness element is any code that shapes, constrains, informs, or directs agent behaviour: a `tool_call` handler that blocks or modifies execution, a `before_agent_start` handler that injects system prompt content, a custom tool that wraps or gates built-in behaviour, a `registerCommand` handler that enforces a workflow step, or text added to `promptGuidelines`.

Some parts of a codebase may be frameworks to allow elements to be created, e.g. a system to allow anti-pattern signal detection, or a system to allow a pairing of anti-patterns and recommended solutions.  These systems should not be considered as harness elements for the purpose of this rubric.  However, if the system starts with various default settings, e.g. specific anti-patterns - those default settings are harness elements for the purpose of this rubric.  This paragraph takes precedence over the requirements set out in this rubric.

## Completeness

- Every harness element in the source is identified — do not rely on the author's own inventory; read the source and find them independently

## DAL Labelling

- Every harness element carries a DAL label in a code comment: FYI, Relevant information, Good practice, or Rules
- Each label matches what the code actually does — a handler that unconditionally blocks is Rules regardless of its name or surrounding comments

## Justification

- Every element labelled Rules or Good practice has a comment stating what observed failure or awareness gap it addresses
- Every element labelled Rules or Good practice has a comment stating what would allow it to be downgraded or removed in future
- **Each cited observed failure MUST link to verifiable evidence**: an absolute path to a pi session log file (under `~/.pi/agent/sessions/` or equivalent) AND a specific line number (or entry id) within that file where the failure is visible. Fabricated, plausible-sounding, or unattributed failure narratives are not acceptable evidence and MUST be marked `needs_revision`.
  - Acceptable forms: `evidence: C:/Users/DavidSant/.pi/agent/sessions/<file>.jsonl:1234` or `evidence: <file>.jsonl entry-id <id>` (where the id can be located in the file).
  - If no such evidence exists for a given element, the element MUST be removed. (Downgrading to FYI is not sufficient — an unjustified Good-practice/Rules item cannot be retained at any DAL level; the corresponding code must be deleted.)
  - Awareness-gap items (where the failure is the agent not knowing something, rather than a behavioural mistake) may cite the documentation gap instead, but MUST link to a specific file:line where the gap exists.

## Thin→Controlling Placement

- No element is at Rules level without a cited observed failure (with the evidence link required above)
- Every element is at the thinnest level that addresses the problem — an element that merely informs should not be Good practice; one that only encourages should not be Rules

## Grader Guidance

- Treat the evidence-link requirement as a hard gate on the Justification criterion: if a Good-practice or Rules element lacks a `session-log-path:line` (or equivalent entry-id) reference, mark Justification as `needs_revision` regardless of how well-written the narrative is.
- Spot-check at least one evidence link per pass by opening the cited file at the cited line and confirming the failure is visible there.
- If the writer claims 'no observed failures exist yet' for an element, the element MUST be removed — not retained at FYI, not retained at Good practice with a hypothetical justification.
