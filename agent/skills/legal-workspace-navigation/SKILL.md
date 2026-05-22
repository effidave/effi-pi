---
name: legal-workspace-navigation
description: Navigating the effi-work legal folder hierarchy and working with legal context files, emails, contracts and other legal documents. Use when legal agents need to read, edit, delete or create files for the matter they are working on.
---

# Legal Workspace Navigation Skill

## When to Use

Use this skill when you need to:
- navigate the effi-work legal folder hierarchy
- interact with legal context files about the client and/or matter
- interact with emails, contracts and other legal documents for the matter
- create or organize files in matter folders
- understand file naming conventions

---

## Folder Hierarchy

```
`C:/Users/DavidSant/effi-work/clients/`
└── {Client}/
    ├── client/
    │   └── context/
    │       └── client_context.md        # Client background context - you may read and write files in the **client/context/** folder for background on the client

    └── projects/
        └── {Matter}/                    # Matter folder -the projects folder may contain multiple matters for the same client
            ├── activity/                # Daily activity logs
            │   └── YYYY-MM-DD.md
            ├── analysis/                # Analysis documents - you may read and write research and analysis files here as needed for your work (see `irac-analysis` skill for structured analysis workflow)
            ├── context/
            │   ├── project_context.md    # Matter background context - you may read and write files in the **project/context/** folder for background on the matter and to maintain project context
            │   ├── requirements.md       # Client instructions (micro-level)
            │   ├── deliverables.md       # Estimable work items with hours
            │   ├── open_questions.md     # Questions needing answers
            │   └── counterparty_positions.md  # Other side's positions
            ├── correspondence/          # incoming and outgoing emails for the matter (see `email-filing` skill)
            │   └── attachments/         # email attachments, one subfolder per email
            │       └── {email-slug}/    # named identically to the correspondence .md file (without extension)
            │           └── filename.ext # original filename preserved
            ├── drafts/                  # ad-hoc working documents - notes, analyses, draft deliverables, etc. You may read and write files here as needed for your work.
            ├── originals/               # original source documents
            ├── precedents/              # precedent documents
            ├── reviews/                 # self-contained review cycles (see `contract-review` skill for how to work with this folder)
            └── tasks.md                 # task tracking
```

---

## Your Access and Permissions

### You MAY:
- Read and write files in your assigned **matter folder**

### You MUST NOT:
- Access folders outside your assigned client/matter
- Read or modify other clients' folders
- Read or modify other matters for the same client
- Use `..` path navigation to escape your workspace
- Read, search, or open files in any `archive/` folder unless the user explicitly asks you to. Archive folders contain superseded or historical content that should not influence current work.

---


## Finding Email Attachments

Attachments received with correspondence emails are stored alongside the correspondence file, not in `originals/`. The path is always derivable from the correspondence filename:

```
correspondence/{email-slug}.md
correspondence/attachments/{email-slug}/{original-filename.ext}
```

For example:
```
correspondence/2025-10-24-1105__danica-mendoza____hws-insolvency-rider-clauses.md
correspondence/attachments/2025-10-24-1105__danica-mendoza____hws-insolvency-rider-clauses/YUM Europe indemnity DM 24.10.2025.docx
```

The correspondence `.md` file contains a `## Attachments` section with relative markdown links directly to each file — follow those links rather than constructing paths manually.

**`originals/` is for working documents** (drafts sent or received as the subject of legal work), not email attachments.

---

## Orientation

When you start work on a matter, you can orient yourself by:
```
Read: {client}/client/context/client_context.md
Read: {matter}/context/project_context.md (and other context files as needed)
List: contents of {matter} subfolders to assess the current status of the workspace
```

---

## If Paths Don't Exist

| Issue | Action |
|-------|--------|
| Folder path doesn't exist | Report to the user; do not create folders |
| Missing context files | Report to the user; they may need to initialize |
| Need access to another matter | Request from the user; do not access directly |

---

## Related Skills

If any of these skills are not present, they may not have been ported to this workspace yet.  If you need access to them, ask the user to add them to the workspace.

- `matter-setup` - Creating new matter workspaces
- `document-filing` - Filing documents in matter folders
- `email-filing` - Filing email correspondence and attachments - works within the correspondence/ folder
- `context-research` - Gathering and updating context files - works with the two context/ folders
- `contract-review` - Structured contract review workflow and output - works within the reviews/ folder
- `document-conversion` - Converting documents between docx and markdown for agent readability (plus some pdf support)
- `using-precedents` - Finding and using precedent documents - works within the precedents/ folder
- `legal-archiving` - Archiving old drafts, correspondence, or review cycles
