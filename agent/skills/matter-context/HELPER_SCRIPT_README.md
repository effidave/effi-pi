# lint-links.sh Helper Script

## Overview

**Purpose:** Verify bidirectional linking between `requirements.md` and `deliverables.md` in matter context files.

**Location:** `~/.pi/agent/skills/matter-context/scripts/lint-links.sh`

**Language:** Bash

**Status:** ✅ Tested and working

---

## What It Does

The script checks:

1. **Requirements → Deliverables links:** Every R## (R1, R2, R3, etc.) in `requirements.md` is referenced in `deliverables.md`
2. **Deliverables → Requirements back-links:** Every D## (D1, D2, D3, etc.) in `deliverables.md` has a valid parent requirement (R##)
3. **No orphans:** No unlinked requirements or deliverables exist

---

## Usage

```bash
~/.pi/agent/skills/matter-context/scripts/lint-links.sh /path/to/context/
```

### Example Output – Valid Links

```
Checking matter context linking: /path/to/context/
─────────────────────────────────────────────────────
Checking requirements → deliverables links...
  ✅ R1: linked in deliverables.md
  ✅ R2: linked in deliverables.md
  ✅ R3: linked in deliverables.md

Checking deliverables → requirements back-links...
  ✅ D1 → R1: valid back-link
  ✅ D2 → R2: valid back-link
  ✅ D3 → R3: valid back-link

─────────────────────────────────────────────────────
Summary:
  Requirements found: 3 (R1 R2 R3)
  Deliverables found: 3 (D1 D2 D3)
  Errors: 0
  Warnings: 0

✅ All R↔D links valid!
```

### Example Output – Errors

```
Checking matter context linking: /path/to/context/
─────────────────────────────────────────────────────
Checking requirements → deliverables links...
  ✅ R1: linked in deliverables.md
  ✅ R2: linked in deliverables.md
  ❌ R4: NOT linked in deliverables.md

─────────────────────────────────────────────────────
Summary:
  Requirements found: 3 (R1 R2 R4)
  Deliverables found: 2 (D1 D2)
  Errors: 1
  Warnings: 0

❌ Linking errors found (see above)
```

---

## Exit Codes

| Code | Meaning |
|------|---------|
| 0 | All R↔D links are valid; no errors or warnings |
| 1 | Linking errors found (missing requirements or deliverables) |
| 2 | Files not found or invalid context directory |

---

## Prerequisites

### File Structure

The script expects a `context/` directory containing:

```
context/
  ├── requirements.md
  └── deliverables.md
```

### Deliverables Table Format

The `deliverables.md` file **must** include a "Requirement" column that links each deliverable to its parent requirement:

```markdown
| # | Deliverable | Type | Estimate | Deadline | Status | Requirement | Source | Notes |
|---|-------------|------|----------|----------|--------|-------------|--------|-------|
| D1 | ... | ... | ... | ... | ... | R1 | ... | ... |
| D2 | ... | ... | ... | ... | ... | R2 | ... | ... |
| D3 | ... | ... | ... | ... | ... | R3 | ... | ... |
```

The script looks for `| R1 |`, `| R2 |`, etc. in the deliverables table.

---

## When to Use

Run the script:
- **After creating a new matter context set** – To verify all requirements have deliverables
- **After editing requirements.md** – To ensure no requirements became orphaned
- **After editing deliverables.md** – To ensure all deliverables are linked to their requirements
- **As part of quality control** – Before finishing matter context updates

---

## Example Workflow

```bash
# 1. Create or edit your requirements and deliverables
# ... (editing in your IDE)

# 2. Check the linking
~/.pi/agent/skills/matter-context/scripts/lint-links.sh \
  "/c/Users/DavidSant/effi-work/clients/My Client/projects/My Matter/context"

# 3. If errors found, fix requirements.md or deliverables.md and re-run

# 4. Commit/finish when exit code is 0
```

---

## Implementation Notes

- Script uses `grep` to extract requirement and deliverable IDs from the markdown tables
- Looks for patterns like `| R1 |` or `| D1 |` in table rows
- Color-coded output (requires terminal that supports ANSI escape codes)
- Fast execution (< 100ms typical)

---

## Troubleshooting

**Problem:** Script says "No requirements or deliverables found"

**Solution:** Check that your requirements.md and deliverables.md have properly formatted markdown tables with `| R## |` and `| D## |` patterns in them.

---

**Created:** 2026-05-21  
**Status:** ✅ Tested with Resource Track (UK) Limited matter context  
**Integration:** Referenced in `matter-context` SKILL.md, section "Verification Tools"
