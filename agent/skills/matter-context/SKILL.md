---
name: matter-context
description: Create or update matter context files in clients/<Client Name>/projects/<Matter>/context, including project_context.md, requirements.md, deliverables.md, open_questions.md, and counterparty_positions.md. Use when setting up a matter or when new information from matter work should update these files.
---

# Matter Context

Use this skill when creating or maintaining matter-level context files.

This includes:
- `project_context.md`
- `requirements.md`
- `deliverables.md`
- `open_questions.md`
- `counterparty_positions.md`

## Scope

This skill is for matter-level context files only:
- `clients/<Client Name>/projects/<Matter>/context/`

Do not use this skill for client-level `client_context.md` files (see `client-context` skill).

## Core Rules

1. Preserve YAML frontmatter exactly unless the user explicitly asks for frontmatter changes.
2. You may update markdown body content freely for accuracy, clarity, and structure.
3. Record accurate facts only. If unknown, leave blank or use a clear placeholder and add the gap to `open_questions.md`.
4. Keep content concise, practical, and action-oriented.
5. Keep naming consistent across all context files.
6. Treat `tasks.md` as the detailed task source of truth and keep context summaries aligned with it.
7. Keep status and outcomes synchronized across files when a requirement or deliverable changes.

## Context File Responsibilities

### `project_context.md`

Purpose:
- Matter overview and high-level operational snapshot.

Should include:
- Matter description and scope summary.
- Key parties and key documents.
- Programme or transaction specifics (where relevant).
- High-level status update and correspondence summary.
- Links or references to deeper detail in sibling context files.

### `requirements.md`

Purpose:
- List client instructions, requested outputs, and core questions.

Should include:
- Requirement table with requirement text, deadline, and source.
- Mark completed requirements clearly (for example, struck through with fulfilled note).
- A concise section for commercial vision and key client questions where relevant.

Rule:
- Only include requirements specifically agreed with the client.  If you have other suggestions, those should go in the open_questions.md document for discussion with the client.  
- Each time you add or edit a requirement, add a reference/link to the source document.
- If a new or edited requirement means there is a new or edited deliverable, add or edit  `deliverables.md` to reflect this, and link the deliverable to the requirement.
- When an item is fulfilled, update this file and ensure related deliverables are also updated.

### `deliverables.md`

Purpose:
- Track concrete work products and their execution status.

Should include:
- Single table as source of truth with columns: ID, deliverable, estimate, deadline, status, notes.
- Clear status values (for example: Not started, In progress, Waiting, Done, N/A).

Rule:
- Only include deliverables specifically agreed with the client - they should all be linked to a requirement in `requirements.md`.  If you have other suggestions, those should go in the `open_questions.md` document for discussion with the client.  
- Each time you add a deliverable, add a reference/link to the requirement in `requirements.md`.
- If a deliverable status changes, reflect the implication in `project_context.md` status summary and close or update linked items in `open_questions.md` if resolved.

### `open_questions.md`

Purpose:
- Track unknowns, clarifications, and decision points.

Should include:
- Question log table with question, raised date, blocking flag, and source.
- Explicit resolved markers and resolution notes.

Rule:
- Remove ambiguity quickly: if evidence exists, mark as resolved and reference the source.

### `counterparty_positions.md`

Purpose:
- Capture the other side's legal/commercial positions and practical impact.

Should include:
- Position summaries mapped to clause/source and impact.

Rule:
- Keep this analytical and source-based, not speculative.

## Required File Shape

Each context file should contain:

1. YAML frontmatter block at top.
2. H1 heading with client and matter name.
3. Structured markdown sections or tables appropriate to the file purpose.
4. A visible `Last updated` date line near the top of body content.
5. Sources [links to sources for the information provided]


Recommended sections for `project_context.md`:
- Overview [a ~50 word summary of the matter]
- Background and Objectives [brief background narrative and summary of the client's goals for the matter - refer to requirements.md and deliverables.md for full detail]
- Risks and Concerns 
- Key Matter Contact(s) [bullet list of key contacts for the matter - each person should also be listed in the client-level Key Contacts table in client_context.md]
- Key Dates [table of important dates and deadlines]
- Key Parties
- Key Documents [bullet list of important documents and their paths]
- Overview of Tasks and Status [brief summary of the current status of the matter - refer to the tasks.md file for the full task list and status]
- Correspondence Summary
- Sources [links to sources for the information provided]


## Create Workflow

When creating a new matter context set, follow this workflow:

1. Confirm target client folder path.
2. Create `project_context.md` first with frontmatter and high-level summary.
3. Create `requirements.md`, `deliverables.md`, `open_questions.md`, and `counterparty_positions.md` with the structures in this skill.
4. Populate only known facts from provided material.
5. Log unknowns in `open_questions.md`.
6. Add source references in each file where assertions are made.

Suggested baseline frontmatter for a new file:

```markdown
---
project_name: "<Matter Name>"
client: "<Client Name>"
created: "YYYY-MM-DD"
last_updated: "YYYY-MM-DD"
status: "active"
dms_matter_id: "<DMS Matter ID, if available>"
estimated_hours: "<Estimated Hours, if available>"
---
```

## Edit Workflow

Almost all matter work generates context updates. When new information arrives, update all affected files, not just one.

When editing an existing matter context set:

1. Read the full file first.
2. Get express user approval for changes to the frontmatter.
3. Maintain structure and clarity in each file.
4. Merge duplicates and remove stale statements.
5. If a requirement is fulfilled, update `requirements.md`, `deliverables.md`, and `open_questions.md` together.
6. If counterparty stance changes, update `counterparty_positions.md` and adjust risk/status notes in `project_context.md`.
7. Update source entries when new evidence is used.

## Verification Tools

### Link Validation Helper Script

After creating or editing `requirements.md` and `deliverables.md`, use the lint-links script to verify bidirectional linking between requirements and deliverables:

```bash
~/.pi/agent/skills/matter-context/scripts/lint-links.sh /path/to/context/
```

**What it checks:**
- Every R## in requirements.md is linked to a D in deliverables.md
- Every D## in deliverables.md has a valid back-reference to its parent R in requirements.md
- No orphaned or unlinked requirements/deliverables

**Returns:**
- ✅ Exit 0 if all links valid
- ❌ Exit 1 if linking errors found
- Error messages pinpoint which R or D is unlinked

**Example:**
```bash
Checking matter context linking: /path/to/context/
✅ R1: linked in deliverables.md
✅ D1 → R1: valid back-link
✅ All R↔D links valid!
```

**Prerequisite:** The deliverables.md table must include a "Requirement" column listing the parent R (e.g. R1, R2, R3).

### Edit Tool Best Practices

The `edit` tool works best for surgical, targeted changes:
- **Use `edit` for:** Changes <100 lines, simple text replacements
- **Use `write` for:** Large rewrites, complex formatting, tables with many pipes/quotes, files >500 lines
- **Why:** `edit` has JSON escaping brittleness when oldText contains pipes, quotes, or complex markdown table syntax

## Quality Checklist

Before finishing, verify:

1. Frontmatter was preserved (unless user requested changes).
2. No hallucinated factual details were introduced.
3. H1 title matches the matter naming used across the matter folder.
4. `requirements.md` and `deliverables.md` are consistent on what is done vs outstanding.
5. **R↔D linking is valid** (use `lint-links.sh` to verify).
6. Resolved items are marked in `open_questions.md` with clear basis.
7. `counterparty_positions.md` entries are tied to clauses/sources and impacts.
8. Sources are present and specific.
