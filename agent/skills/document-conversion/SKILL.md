---
name: document-conversion
description: Converting documents between formats using the effi-io CLI. Use when (1) converting Word (.docx) to markdown for reading or editing, (2) converting markdown back to Word for delivery, (3) reading document content without creating files, (4) fixing ordinal formatting in legal markdown, (5) converting .pdf to markdown or Word,  (6) comparing two docx documents to produce tracked changes, or (7) merging edited markdown back into a Word document preserving original formatting and styles.
---

# Document Conversion

All tools are available via the **effi-io CLI** — `python -m effi_io.cli <command>`.

## Invocation

```bash
python -m effi_io.cli <command> [args]
```

All paths must be **absolute**. Use forward slashes or escaped backslashes.

## Command Reference

| Task | Command |
|------|---------|
| Read docx content (no file created) | `read-docx-as-md <file_path>` |
| Convert to markdown file | `convert-to-md <file_path>` |
| Convert to Word | `convert-to-docx <file_path>` |
| Merge edits into docx | `merge-md-to-docx <md_path> <target_docx_path>` |
| Preview ordinal fixes | `preview-ordinal-fixes <markdown_path>` |
| Fix ordinal formatting | `proofread-ordinals <markdown_path>` |
| Compare two documents | `compare-documents <original_path> <revised_path>` |
| Convert PDF to docx | `convert-pdf-to-docx <file_path>` |
| Watch file (keep alive) | `watch-file <source_path> <destination_path>` |
| Sync docx ↔ markdown (keep alive) | `sync-document <file_path>` |
| List active watchers/syncs | `list-file-watchers` |
| Stop a watcher/sync | `stop-watching-file <watcher_id>` |
| Get Word Online URL | `open-in-word-online <file_path>` |

All commands print JSON to stdout.

---

## Read Without Creating Files

```bash
python -m effi_io.cli read-docx-as-md "C:/path/to/document.docx"
```

Returns markdown content directly for review/analysis. No file is written.

**Tracked changes modes:**
- `--changes-mode final` (default) — insertions visible, deletions hidden
- `--changes-mode markup` — inline `<del>`/`<ins>` tags with author, date, and change IDs. Includes a `<!-- [changes-brief] -->` summary block.

---

## Convert TO Markdown

```bash
python -m effi_io.cli convert-to-md "C:/path/to/document.docx"
```

**Inputs:** `.docx`, `.pdf`, `.msg`, `.xlsx`, `.pptx`  
**Output:** Creates `.md` with the same base name (replaces extension).

**Key options:**

| Option | Default | Meaning |
|--------|---------|---------|
| `--format agent` | ✓ | Includes `para_id` markers for editing round-trips |
| `--format pure_md` | | Clean markdown without para markers |
| `--format clean` | | Clean markdown, no markers |
| `--format pure_md_comments` | | pure_md with comment annotations |
| `--overwrite` / `--no-overwrite` | overwrite | Whether to overwrite an existing `.md` |
| `--changes-mode final` | ✓ | Final text only |
| `--changes-mode markup` | | Tracked changes as `<del>`/`<ins>` |
| `--force` | | Allow overwriting a *newer* output file |

**Table merged cells (agent format):** Horizontal/vertical spans render as `<!-- MERGED_CELL -->`. Only the first occurrence keeps the `<!-- pid:XXXX -->` marker. Do not edit `<!-- MERGED_CELL -->` cells.

---

## Convert TO Word

```bash
python -m effi_io.cli convert-to-docx "C:/path/to/document.md"
# optional explicit output path:
python -m effi_io.cli convert-to-docx "C:/path/to/document.md" "C:/path/to/output.docx"
```

**Key options:**

| Option | Default | Meaning |
|--------|---------|---------|
| `--no-detect-plain-ordinals` | detect=on | Disable auto-format of plain ordinals |
| `--no-smart-quotes` | smart=on | Disable typographic quote conversion |
| `--format agent\|pure_md` | agent | Intermediate markdown format when input is docx |
| `--override-patterns <json\|path>` | | Custom ordinal/defterm patterns (JSON string or file path) |
| `--force` | | Allow overwriting a newer output file |

Always overwrites an existing `.docx` at the output path.

---

## Merge Edited Markdown into Word

```bash
python -m effi_io.cli merge-md-to-docx \
  "C:/path/to/edited.md" \
  "C:/path/to/original.docx" \
  --output-path "C:/path/to/output.docx"
```

Diffs the edited markdown against the target docx at paragraph level and applies edit/add/delete operations directly to the docx XML — preserving all formatting, styles, numbering, and structure that markdown cannot represent. The target docx is **never modified**; a new output file is created.

**Return JSON fields:**

| Field | Meaning |
|-------|---------|
| `edits` | Paragraph text changes applied |
| `adds` | New paragraphs inserted |
| `deletes` | Paragraphs removed |
| `moves` | Paragraphs detected as moved (review required) |
| `comments_added` | New comments inserted |
| `comments_changed` | Existing comments modified |
| `warnings` | Operation warnings |
| `fuzzy_aligned` | `true` if text-similarity fallback was used |

### Alignment modes

**Para-ID match** (best quality): When ≥10% of para markers in the markdown match target docx para IDs, paragraphs are matched by exact ID. This is the default when markdown was generated from the same docx via `convert-to-md`.

**Fuzzy text alignment** (fallback): When <10% of para IDs match, the tool falls back to text-similarity matching. A warning is emitted. Review output carefully when this triggers.

### Output path collision avoidance

Avoid overwriting the target docx. Use a suffix convention like `-dev1.docx`, `-dev2.docx`.

### Key warnings

| Warning | Meaning |
|---------|---------|
| "Used text-similarity alignment…" | Fuzzy fallback triggered — review output |
| "Cannot delete paragraph with section break" | Section break preserved |
| "Migrated N bookmark marker(s)" | Bookmarks moved to adjacent paragraph |
| "Cleared last paragraph in table cell" | Table cell emptied (Word requires ≥1 paragraph) |
| "ADD: Collision … → generated" | Duplicate para_id auto-resolved |

---

## Compare docx Documents

```bash
python -m effi_io.cli compare-documents \
  "C:/path/to/original.docx" \
  "C:/path/to/revised.docx" \
  --output-path "C:/path/to/comparison.docx" \
  --revised-author "Agent" \
  --granularity word
```

Produces a tracked-changes docx using Word automation.

| Option | Default | Meaning |
|--------|---------|---------|
| `--output-path` | | Output path (optional) |
| `--revised-author` | | Author name for tracked changes |
| `--granularity word\|character` | word | Comparison granularity |

---

## Ordinal Proofing

Legal documents need ordinals formatted correctly for md→docx conversion.

**Preview (dry run):**
```bash
python -m effi_io.cli preview-ordinal-fixes "C:/path/to/document.md"
```

**Apply fixes:**
```bash
python -m effi_io.cli proofread-ordinals "C:/path/to/document.md"
```

Converts `1.1 Text` → `**1.1** Text`, `(a) Text` → `**(a)** Text`, etc.

---

## Pre-Conversion Dash Check

Before calling `convert-to-docx` or `merge-md-to-docx`, scan the source markdown for em dash (`—`, U+2014) and en dash (`–`, U+2013).

**Rule: Always replace.** All em/en dashes must be replaced with a plain hyphen (`-`) before conversion. One hyphen per dash, not `--`. This is mandatory.

```bash
# Check for dashes:
grep -Pn "[–—]" "C:/path/to/document.md"
# Replace (sed):
sed -i 's/[–—]/-/g' "C:/path/to/document.md"
```

---

## Override Patterns for MD-to-DOCX Conversion

Customise how markdown is parsed when converting to Word — use when documents have non-standard clause numbering, custom defined-term syntax, etc.

### Pattern Types

| Key | Purpose | Example Match |
|-----|---------|---------------|
| `ordinal` | Formatted ordinals (bold/heading) | `**1.2**`, `## Schedule 1` |
| `plain_text_ordinal` | Unformatted ordinals | `1.2 text`, `(a) text` |
| `defterm` | Defined term detection | `**Term** means`, `(the "Term")` |

### JSON Format

```json
{
  "ordinal": [
    {
      "name": "Article",
      "text_pattern": "^Article\\s+(\\d+)",
      "ordinal_group": 1,
      "style": "TitleClause"
    }
  ],
  "defterm": [
    {
      "name": "BracketDefTerm",
      "pattern": "\\[\\[([A-Z][a-zA-Z]+)\\]\\]",
      "term_group": 1
    }
  ]
}
```

Pass as inline JSON string or file path:

```bash
python -m effi_io.cli convert-to-docx "doc.md" \
  --override-patterns '{"ordinal":[{"name":"Article","text_pattern":"^Article\\s+(\\d+)","ordinal_group":1,"style":"TitleClause"}]}'

python -m effi_io.cli convert-to-docx "doc.md" \
  --override-patterns "C:/path/to/overrides.json"
```

**Key principles:**
1. First match wins — override patterns prepend to defaults
2. Double-escape backslashes in inline JSON strings: `\\\\s+`
3. Test incrementally; use a file for complex overrides

---

## Numbering Mode (Memo Mode)

For memos, letters, and narrative documents that *quote* clause numbers but should not have Word auto-numbering applied, add `numbering: none` to the YAML front matter:

```yaml
---
title: "Proposed IP Clause Amendments"
numbering: none
---
```

**Effect:**
- Bold ordinals like `**2.3**` stay as plain bold text — no Word `numPr`
- Markdown headings (`#`, `##`, `###`) still get heading styles
- Para markers simplified to `<!-- [para:ID] -->`
- Flag survives round-trips: md→docx→md preserves `numbering: none`

No CLI flag changes needed — the document is self-describing.

---

## Automatic Archiving

Both `convert-to-md` and `convert-to-docx` automatically archive input and output files before conversion into `{matter_folder}/archive/YYYYMMDD-HHMMSS-filename.ext`.

**Matter folder detection:**
1. Looks for a `projects/` ancestor in the file's path hierarchy
2. Falls back to any parent containing `drafts/` or `archive/`

Silently skipped if no matter folder is found.

Return JSON includes `archived_input` and `archived_output` paths.

---

## Keep-Alive Commands

`watch-file` and `sync-document` start background processes and keep the CLI alive until `Ctrl+C`. The watcher/sync ID is printed in the JSON response and cleaned up automatically on exit.

```bash
# Watch a file (copies on change):
python -m effi_io.cli watch-file "C:/source/doc.md" "C:/dest/doc.md" --poll-interval 2.0

# Sync docx ↔ markdown:
python -m effi_io.cli sync-document "C:/path/to/doc.md" --onedrive

# List active:
python -m effi_io.cli list-file-watchers

# Stop manually:
python -m effi_io.cli stop-watching-file <watcher_id>
```

---

## Common Workflows

**Review a document:**
```bash
python -m effi_io.cli read-docx-as-md "C:/originals/contract.docx"
```

**Review with tracked changes visible:**
```bash
python -m effi_io.cli read-docx-as-md "C:/originals/contract.docx" --changes-mode markup
```

**Prepare for editing:**
```bash
python -m effi_io.cli convert-to-md "C:/originals/contract.docx" --format agent
```

**Deliver edited document (fresh conversion):**
```bash
python -m effi_io.cli preview-ordinal-fixes "C:/drafts/contract.md"
python -m effi_io.cli proofread-ordinals "C:/drafts/contract.md"
python -m effi_io.cli convert-to-docx "C:/drafts/contract.md"
```

**Merge edits back into original (preserves formatting):**
```bash
python -m effi_io.cli merge-md-to-docx \
  "C:/reviews/agent-draft.md" \
  "C:/originals/contract.docx" \
  --output-path "C:/reviews/agent-draft-merged.docx"
```

**Compare two versions:**
```bash
python -m effi_io.cli compare-documents \
  "C:/originals/contract.docx" \
  "C:/drafts/contract-revised.docx" \
  --output-path "C:/reviews/contract-comparison.docx" \
  --revised-author "Agent"
```
