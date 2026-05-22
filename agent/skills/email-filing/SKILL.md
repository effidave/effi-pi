---
name: email-filing
description: File emails from local stores (_inbox/_sent) into the current client matter's correspondence folder. Script-first workflow — runs file-emails.py to do all the work in one bash call. Requires client and matter context set via /cm — if not set, stop and ask the user to run /cm first.
---

# Email Filing Skill

File correspondence from pre-fetched local email stores (`_inbox/`, `_sent/`) into the active matter workspace.

**Use the script `C:/Users/DavidSant/effi-work/file-emails.py` — do not read, classify, or write files manually.** The script handles everything in one call and is far cheaper in tokens than the agent doing it step by step.

---

## Primary Path — Run the Script

### 1. Resolve the client domain

Read `client_context.md` at `{matter_path}/../../client/context/client_context.md`.
- Look for `domains:` (list) or `domain:` (single) in the YAML frontmatter.
- If empty, ask the user: *"What is the client's email domain (e.g. acme.co.uk)?"*

### 2. Run the script

```bash
python3 "C:/Users/DavidSant/effi-work/file-emails.py" \
  --domain "{client_domain}" \
  --matter "{matter_path}"
```

**Multiple domains** — comma-separate them:
```bash
--domain "acme.co.uk,acme.com"
```

**Preview without writing** (dry run):
```bash
python3 "C:/Users/DavidSant/effi-work/file-emails.py" \
  --domain "{client_domain}" \
  --matter "{matter_path}" \
  --dry-run
```

### 3. Report the script output to the user

The script prints a summary. Relay it:
- ✅ Filed: N emails
- ⏭ Already filed (skipped): N
- 📎 Attachments copied
- ⚠️ Skipped (internal/auto): list

### 4. Agent review pass — things the script cannot judge

After the script completes, do a targeted review. These four things require reading the content:

#### 4a. Internal emails with substantive content sent to internal recipients only

The script skips any `@harperjames.co.uk` sender email where the client domain does not appear in `to`/`cc`. This is correct for trivial acks, but **wrong for emails that contain substantive scope, advice, or matter decisions addressed internally**.

Check the script's "Skipped (internal/auto)" list. For each skipped internal email, read its body. If it contains substantive matter content (e.g. scope description, cost estimate, strategy note), file it manually using the steps in the Fallback section below.

#### 4b. Multi-matter clients

If the client has more than one active matter, the script files everything into the matter you passed on the command line. Read any emails whose subject or body is ambiguous and confirm they belong to this matter. If not, move the correspondence file to the correct matter folder:

```bash
mv "{matter_path}/correspondence/{filename}" "{correct_matter_path}/correspondence/{filename}"
# and move any attachments folder if present
mv "{matter_path}/correspondence/attachments/{slug}" "{correct_matter_path}/correspondence/attachments/{slug}"
```

#### 4c. Emails from unexpected addresses

The script only finds emails where the client domain appears in the file. If the client contacted you from a personal address (e.g. `jon@gmail.com`) those emails will be missed. Scan the thread history in the filed emails for any addresses that look like the client but use a different domain, then search for those too:

```bash
grep -rl "unexpected@address.com" "C:/Users/DavidSant/effi-work/_inbox" --include="*.md"
```

File any found emails using the Fallback steps below.

#### 4d. Update client_context.md with the confirmed domain

If the domain was not already set in `client_context.md`, update it now so future runs of the script pick it up automatically. Use the **client-context** skill.

### 5. Improve topic slugs (optional)

The script derives topic slugs mechanically from the subject line. Emails with generic subjects (e.g. `RE: EULA`, `RE: Agreement`) will all get the same slug. If you want more descriptive filenames, rename the files — **but you must also rename the matching attachments subfolder** to keep the links working.

For each file you want to rename:

```bash
# 1. Rename the correspondence file
mv "{corr_dir}/{old-slug}.md" "{corr_dir}/{new-slug}.md"

# 2. If it has attachments, rename the subfolder to match
mv "{corr_dir}/attachments/{old-slug}" "{corr_dir}/attachments/{new-slug}"

# 3. Update the attachment links inside the file
# The ## Attachments section contains links like:
#   attachments/{old-slug}/filename.docx
# These must be updated to:
#   attachments/{new-slug}/filename.docx
```

Use `edit` with a targeted replacement to update the links inside the file. Do **not** rewrite the whole file.

Only rename if the improved slug adds real navigational value — do not rename for cosmetic reasons alone.

---

## What the Script Does

- Greps `_inbox` and `_sent` (including subfolders) for the client domain
- Deduplicates against already-filed emails by `internet_message_id`
- Skips internal-only HJ threads, admin role senders, YOPA messages, and calendar acceptances
- Builds filenames: `YYYY-MM-DD-HHMM__sender-slug____topic-slug.md`
- Writes correspondence files to `{matter_path}/correspondence/`
- Copies attachments to `{matter_path}/correspondence/attachments/{email-slug}/`
- Infers `client` and `matter` names from the folder path (override with `--client-name` / `--matter-name` if needed)

---

## Fallback — Manual Filing

Only use the steps below if the script fails, or to file individual emails identified in the agent review pass above.

---

## Pre-flight Check — Client & Matter Context

**Before doing anything else**, confirm that client and matter are set. The `/cm` extension injects this into every system prompt turn:

```
## Current Client & Matter Context
- **client_id**: `<client folder name>`
- **matter_name**: `<matter folder name>`
- **matter_path**: `C:\Users\DavidSant\effi-work\clients\<client>\projects\<matter>`
```

**If these fields are not present:**

> ⚠️ No client/matter context is set. Please run `/cm` to select a client and matter first.

**Do not proceed until context is confirmed.**

---

## Domain Resolution

You need the client's email domain(s) to search. Resolve in this order:

1. Read `client_context.md` at `{matter_path}/../../client/context/client_context.md`
   - Look for `domains:` (list) or `domain:` (single) in the YAML frontmatter
   - Use all listed domains
2. If no domain found, ask: *"What is the client's email domain (e.g. acme.co.uk)?"*

---

## Step 1: Search

Run one bash command per domain for both stores:

```bash
# Inbox
grep -rl "domain.com" "C:\Users\DavidSant\effi-work\_inbox" --include="*.md" | sort

# Sent
grep -rl "domain.com" "C:\Users\DavidSant\effi-work\_sent" --include="*.md" | sort
```

This matches on any occurrence in the file — from/to addresses, quoted threads.

For multiple domains, run once per domain and merge the result sets.

---

## Step 2: Dedup — skip already-filed emails

List what's already in the matter's correspondence folder:

```bash
ls "{matter_path}/correspondence/"
```

For each search result, check whether it is already filed using **two checks**:

1. **Date + sender slug match**: does a correspondence file exist whose name starts with the same `YYYY-MM-DD-HHMM` prefix and contains the same sender slug?
2. **internet_message_id match** (definitive): read the `email_id` frontmatter field from existing correspondence files that look like candidates and compare against the source email's `internet_message_id` frontmatter field.

Skip any email that passes either check. Report the count of already-filed emails to the user.

---

## Step 3: Classify remaining emails

| Category | Action |
|---|---|
| Substantive client correspondence, advice, instructions, attachments | **File** |
| Internal matter admin with useful metadata (rate confirmations, DMS IDs, etc.) | **File** (use judgement) |
| Automated calendar acceptances / declines (google.com, calendar systems) | **Skip** |
| Internal system notifications with no substantive content | **Skip** |

For multi-matter clients: read the body to confirm matter assignment before filing.

Read each source file with the `read` tool. Use the frontmatter metadata first; read the body only if needed to classify or resolve matter.

---

## Step 4: Construct the output filename

Source filename pattern: `YYYY-MM-DD-HHMMSS_HEX.md`

Target filename pattern: `YYYY-MM-DD-HHMM__sender-slug____topic-slug.md`

### Date + time
- Extract from source filename: `YYYY-MM-DD` and first 4 digits of time component = `HHMM`
- Example: `2025-10-24-110528_...md` → `2025-10-24-1105`

### Sender slug
- Take the `from_address` frontmatter field
- Extract the local part (before `@`): `danica.mendoza@zellis.com` → `danica.mendoza`
- Replace `.` with `-` and lowercase: `danica-mendoza`
- Special cases: `david.sant@harperjames.co.uk` → `david-sant`

### Topic slug
- Derive from `subject` frontmatter field
- Strip boilerplate prefixes: `Re:`, `RE:`, `FW:`, `Fwd:`, matter reference codes like `[HJ-XXXX-...]`
- Lowercase, replace spaces/punctuation with `-`, max ~5 words
- Example: `"RE: Zebrotech R&D agreement - draft review [HJ-1234]"` → `zebrotech-rd-agreement-draft-review`

Full example: `2025-10-24-1105__danica-mendoza____hws-insolvency-rider-clauses.md`

---

## Step 5: Write the correspondence file

Use the `write` tool (never `edit` — the file doesn't exist yet).

### Target path
```
{matter_path}/correspondence/{filename}
```

### File format

```markdown
---
email_id: {internet_message_id from source frontmatter}
client: {client_id}
matter: {matter_name}
---

# Email: {subject}

**Date:** {received}
**From:** {from_address}
**To:** {to_addresses joined with ", "}
**CC:** {cc_addresses joined with ", " — omit line if empty}
**Subject:** {subject}

---

{full body content from source file, starting from "# New Content" heading onwards}
```

**Rules:**
- Include the `# New Content` heading if present in the source — do not strip it
- Preserve the full body including all quoted/forwarded thread history — never truncate
- Omit the `**CC:**` line entirely if `cc_addresses` is empty
- Write the `## Attachments` section last, after the body — populate it in Step 6 once attachments are copied; write an empty section if there are none

---

## Step 6: Copy attachments

Check whether the source file has attachments in its frontmatter:

```yaml
attachments:
- filename: some-document.docx
  local_path: ./2025-10-24-110528_0003E9D211DC0000_attachments/some-document.docx
```

If the source has no attachments, write an empty `## Attachments` section in the correspondence file and skip this step.

### Target folder structure

Attachments for each email go into a subfolder named after the correspondence file (without `.md`):

```
{matter_path}/correspondence/attachments/{email-slug}/
```

For example, for `2025-10-24-1105__danica-mendoza____hws-insolvency-rider-clauses.md`:

```
correspondence/
  2025-10-24-1105__danica-mendoza____hws-insolvency-rider-clauses.md
  attachments/
    2025-10-24-1105__danica-mendoza____hws-insolvency-rider-clauses/
      YUM Europe indemnity, rep and warranty DM 24.10.2025.docx
```

The subfolder name matching the correspondence filename guarantees uniqueness and lets any agent reconstruct the path from the email filename alone.

### Copy steps

1. Identify the source attachments directory:
   ```
   {source_file_dir}/{source_basename_without_ext}_attachments/
   ```
   e.g. `C:\Users\DavidSant\effi-work\_inbox\2025-10-24-110528_0003E9D211DC0000_attachments\`

2. Create the target subfolder (and `attachments/` parent if needed):
   ```bash
   mkdir -p "{matter_path}/correspondence/attachments/{email-slug}"
   ```

3. Copy each attachment file:
   ```bash
   cp "source_attachments_dir/filename.docx" "{matter_path}/correspondence/attachments/{email-slug}/filename.docx"
   ```
   Preserve the original filename — no date prefix needed since the folder is already unique.

### Reference in the correspondence file

In the `## Attachments` section, list each attachment as a relative markdown link:

```markdown
## Attachments

- [filename.docx](attachments/{email-slug}/filename.docx) (51.6 KB)
```

This lets any agent open the attachment directly from the correspondence file without reconstructing paths.

---

## Step 7: Report

Summarise to the user:

- ✅ Filed: N emails (inbox: X, sent: Y)
- ⏭ Already filed (skipped): N
- 📎 Attachments copied: list filenames → originals/
- ⚠️ Skipped (auto/system): list subjects
- ❓ Flagged for review (ambiguous matter): list subjects

---

## Critical Rules

1. **Do NOT proceed without `/cm` context** — check for `client_id`, `matter_name`, `matter_path` first.
2. **Do NOT use `edit` for new correspondence files** — always use `write`.
3. **Do NOT strip quoted content** — preserve the full email thread; it is needed for downstream intent analysis.
4. **Do NOT use `**/` prefix in glob patterns** — it breaks in this environment. Use explicit paths.
5. **Do NOT invent display names** — derive sender slug only from `from_address` frontmatter.
6. **Do NOT copy attachments to `originals/`** — that folder is for documents being actively worked on, not email attachments. Use `correspondence/attachments/{email-slug}/` instead.
7. **Do NOT use MCP tools** (`search_local_emails`, `copy_email_to_correspondence`, `file_email_to_workspace`) — bash + read + write is the primary path.

---

## Related Skills

- **client-context** — reading `client_context.md` to find the client domain
- **matter-context** — updating `project_context.md` after filing
- **requirements-extraction** — extracting requirements from filed correspondence
- **work-planning** — turning requirements into deliverables and estimates
