# MHP Good Practice

This document contains some suggestions for good practice in relation to the Minimal Harness Principles.

N.b. dirty draft including slop - needs review

## Awareness and Capability Principle (ACP)

## Autonomy Principles (AP)

## Application of the Autonomy Principles

### Graded Autonomy For Awareness (GAFA)

### Graded Autonomy For Implementation (GAFI)

## Appendix 1 - Support and Maintenance

## Clarifications and Amendments

### Simultaneous Application of GAFA and GAFI (clarifying §5 and §6)

GAFA (§5) and GAFI (§6) are **parallel, independently-escalating tracks** for the same concern. A concern may be at a different phase level for awareness vs. implementation. For example, a concern may be at GAFA-5a-iii (focused tools provided to support awareness) while still at GAFI-6a-i (model decides how to implement, no encouragement yet needed). Escalation decisions for each track are made independently, based on evidence specific to each dimension.

### Cross-session Recurrence as the Evidential Basis for Escalation (extending FUP-9)

Principle 9 (FUP-9) calls for “a suite of logging and analysis tools to allow another agent to assess what is working or not working.” Specifically, the evidential basis for escalating a concern’s phase (GAFA §5a, GAFI §6a) should be **confirmed signal recurrence across sessions** — not a single occurrence. A single observation may reflect a transient issue; recurrence after an intervention at a lower phase is the evidence that a higher phase is warranted.

A **concern manifest** (`~/.pi/agent/concerns/manifest.json`) is the recommended mechanism for maintaining this cross-session evidence. It records the current phase of each concern, its escalation history, and per-signal recurrence counts across all reviewed sessions. Analysis tools (e.g., `pi-log-analyst`) should read this manifest before grading recommendations, and update it after each analysis run. FUP-9 should be understood to include this cross-session recurrence tracking infrastructure as a required component of the logging and analysis suite.

### De-escalation (extending FUP-8)

Principle 8 (FUP-8) states that the harness should be revisited and revised as models improve. This explicitly includes **de-escalation** — stepping back from a more controlling phase to a less controlling phase when the target signal has stopped recurring. De-escalation should be evidence-driven in the same way as escalation: the absence of a confirmed signal across multiple sessions (suggested threshold: ≥ 5 sessions with no recurrence after an intervention) is the signal to consider stepping back one phase level. De-escalation is not automatic; it requires the same evidence-based review as escalation, and should be recorded in the concern manifest with the same rigour as an escalation step.

---

## Appendix 2 - Notes for Humans

## Appendix 3 - Notes for Agents



