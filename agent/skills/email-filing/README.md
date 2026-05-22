~/.pi/agent/skills/email-filing/SKILL.md — new skill at C:\Users\DavidSant\.pi\agent\skills\email-filing\SKILL.md

 ### Key design decisions

 ┌────────────────────────────────────┬────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
 │ Decision                           │ Rationale                                                                                                                                                              │
 ├────────────────────────────────────┼────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ Pre-flight /cm check               │ The /cm extension injects client_id, matter_name, matter_path into every system prompt turn. The skill checks for these fields and hard-stops with a user-facing       │
 │                                    │ message if they're absent — no guessing at paths.                                                                                                                      │
 ├────────────────────────────────────┼────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ Domain resolution from             │ The client context file always lives at {matter_path}/../../client/context/client_context.md and has a domains: frontmatter field. The skill reads it automatically,   │
 │ client_context.md                  │ only falling back to asking the user if it's missing.                                                                                                                  │
 ├────────────────────────────────────┼────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ Same MCP tools as the legacy skill │ search_local_emails + copy_email_to_correspondence (effi-core server) are unchanged — this skill just wraps them in the /cm-aware context pattern.                     │
 ├────────────────────────────────────┼────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ Two-layer dedup preserved          │ Layer 1: already_filed flags from search_local_emails (requires matter_path). Layer 2: skipped: true from copy_email_to_correspondence. Both layers are documented     │
 │                                    │ clearly.                                                                                                                                                               │
 ├────────────────────────────────────┼────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ PowerShell fallback                │ Retained from the legacy skill for when MCP tools are unavailable, with bash tool invocation guidance appropriate for pi.                                              │
 ├────────────────────────────────────┼────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ Reporting template                 │ Structured 5-line summary (filed, skipped-already, attachments, skipped-auto, flagged) so the user gets a consistent output every time.                                │
 └────────────────────────────────────┴────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘

### Key changes from the first version

 Bash is now the only path — MCP tools are gone entirely (no primary/fallback split). The skill uses grep -rl, ls, cp, mkdir -p directly.

 Precise filing instructions the agent can actually execute without MCP:

 ┌──────────────────────┬──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┐
 │ Step                 │ What the skill now specifies                                                                                                                                                         │
 ├──────────────────────┼──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ Search               │ Exact grep -rl "domain.com" ... --include="*.md" commands for both stores                                                                                                            │
 ├──────────────────────┼──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ Dedup                │ Two-layer check: date+sender slug prefix match, then email_id frontmatter comparison — replicates what the MCP tool did                                                              │
 ├──────────────────────┼──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ Filename             │ Step-by-step rules derived from actual filename patterns observed (YYYY-MM-DD-HHMMSS_HEX.md → YYYY-MM-DD-HHMM__sender____topic.md), including how to strip RE:/FW:/HJ reference      │
 │ construction         │ codes from the topic slug                                                                                                                                                            │
 ├──────────────────────┼──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ File format          │ Correct YAML frontmatter (email_id, client, matter) matching the current live format in the correspondence folder, not the older no-frontmatter format                               │
 ├──────────────────────┼──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ Attachment path      │ Exact pattern for the _attachments sibling directory, date-prefix rule for originals/, and the mkdir -p guard                                                                        │
 ├──────────────────────┼──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ Body                 │ Explicit rule to include # New Content heading and all quoted history                                                                                                                │
 └──────────────────────┴──────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────────┘
