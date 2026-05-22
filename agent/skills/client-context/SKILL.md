---
name: client-context
description: Work with client context files at clients/<Client Name>/client/context/client_context.md. Use this skill when first creating the file or when new information from your work on a client matter requires you to update the information in the file.
---

# Client Context

Use this skill when first creating a `client_context.md` file to record useful client-level information or when new information from your work on a client matter requires you to update the client-level information in the file.

## Scope

This skill is for client-level context files only:
- `clients/<Client Name>/client/context/client_context.md`

Do not use this skill for matter-level `project_context.md` files (see `project-context` skill).

## Core Rules

1. Preserve YAML frontmatter exactly unless the user explicitly asks for frontmatter changes.
2. You may update markdown body content freely for accuracy, clarity, and structure.
3. Record accurate email, website, registration numbers, addresses, VAT, phone, dates if you have them. If unknown, leave blank or use a clear placeholder and add it to Information Gaps.
4. Keep content concise, practical, and action-oriented.
5. Keep client naming consistent.

## Required File Shape

Each `client_context.md` should contain:

1. YAML frontmatter block at top.
2. H1 heading with client name.
3. Structured markdown sections.

Recommended sections:
- Overview [a ~50 word summary of the client and what they do]
- Key Contacts [table containing name, role, email, notes]
- Group Structure / Territories [brief description of the client's organizational structure and geographical presence]
- Services Offered [bullet list of the client's main products/services]
- Business Model [brief description of how the client generates revenue]
- Regulatory Stance [summary of the client's approach to regulatory compliance with a bullet list of any specific regulatory regimes that are particularly relevant to the client, together with the client's stance on them, if known]
- Preferences and Notes [any specific client preferences or important client-level notes]
- Information Gaps [checklist of missing key details]
- Sources [list of sources for the information provided]

## Create Workflow

When creating a new `client_context.md`, follow this workflow:

1. Confirm target client folder path.
2. Add YAML frontmatter with baseline fields.
3. Add section structure from this skill.
4. Populate only known facts from provided material.
5. Add unknown items to Information Gaps as checkboxes.
6. Add Sources section listing where facts came from.

Suggested baseline frontmatter for a new file:

```markdown
---
client_name: "<Client Name>"
website: ""
domain: ""
created: "YYYY-MM-DD"
last_updated: "YYYY-MM-DD"
---
```

## Edit Workflow

When you are working on a client matter, you may find new information that is relevant to the client-level context. In this case, you can update the `client_context.md` file to keep it accurate and up to date.

When editing an existing `client_context.md`:

1. Read the full file first.
2. Get express user approval for changes to the frontmatter.
3. Maintain structure and clarity in the body.
4. Merge duplicates and remove stale statements.
5. Ensure Information Gaps reflects outstanding unknowns.
6. Update Sources entries in the markdown body when new evidence is used.


## Quality Checklist

Before finishing, verify:

1. Frontmatter was preserved (unless user requested changes).
2. No hallucinated factual details were introduced.
3. H1 title matches `client_name`.
4. Information Gaps captures all missing key details.
5. Sources are present and specific.