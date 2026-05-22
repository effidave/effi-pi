#!/bin/bash
# lint-links.sh — Verify bidirectional R ↔ D linking in matter context files
#
# Usage:
#   ./lint-links.sh /path/to/context/
#   ./lint-links.sh /path/to/context/ --strict
#
# Checks:
#   1. Every R## in requirements.md has a corresponding D in deliverables.md
#   2. Every D## in deliverables.md back-references its R in requirements.md
#   3. No orphaned R or D entries
#
# Exit codes:
#   0 = All links valid
#   1 = Linking errors found
#   2 = Files not found or invalid context directory

set -e

CONTEXT_DIR="${1:-.}"
STRICT_MODE="${2:-}"

REQ_FILE="$CONTEXT_DIR/requirements.md"
DEL_FILE="$CONTEXT_DIR/deliverables.md"

# Color codes for output
RED='\033[0;31m'
GREEN='\033[0;32m'
YELLOW='\033[1;33m'
NC='\033[0m' # No Color

# Validate files exist
if [[ ! -f "$REQ_FILE" ]]; then
  echo -e "${RED}❌ Error: requirements.md not found at $REQ_FILE${NC}"
  exit 2
fi

if [[ ! -f "$DEL_FILE" ]]; then
  echo -e "${RED}❌ Error: deliverables.md not found at $DEL_FILE${NC}"
  exit 2
fi

# Extract requirement IDs (R1, R2, R3, etc.) from requirements.md
# Look for table rows like "| R1 | ..." or pipe-separated columns
REQUIREMENTS=$(grep -oE '\| R[0-9]+' "$REQ_FILE" | sed 's/| //' | sort -u)

# Extract deliverable IDs (D1, D2, D3, etc.) from deliverables.md
DELIVERABLES=$(grep -oE '\| D[0-9]+' "$DEL_FILE" | sed 's/| //' | sort -u)

ERRORS=0
WARNINGS=0

echo "Checking matter context linking: $CONTEXT_DIR"
echo "─────────────────────────────────────────────────────"

# Check 1: Every R has a corresponding D (or is listed in requirements.md "Covered by" column)
echo "Checking requirements → deliverables links..."
for req in $REQUIREMENTS; do
  # Look for the requirement linked in deliverables.md "Covered by" column or in the deliverable notes
  if grep -q "$req" "$DEL_FILE"; then
    echo -e "  ${GREEN}✅${NC} $req: linked in deliverables.md"
  else
    echo -e "  ${RED}❌${NC} $req: NOT linked in deliverables.md"
    ((ERRORS++))
  fi
done

echo ""
echo "Checking deliverables → requirements back-links..."
# Check 2: Every D has a back-reference to its parent R
for del in $DELIVERABLES; do
  # Extract the parent requirement from the deliverable's "Covered by" column
  # Pattern: "| # | Deliverable | ... | R1 |" 
  PARENT_REQ=$(grep "^| $del " "$DEL_FILE" | grep -oE '\| R[0-9]+' | head -1 | sed 's/| //')
  
  if [[ -z "$PARENT_REQ" ]]; then
    echo -e "  ${YELLOW}⚠️${NC}  $del: No parent requirement found in deliverables.md"
    ((WARNINGS++))
  else
    # Check that parent requirement exists in requirements.md
    if grep -q "$PARENT_REQ" "$REQ_FILE"; then
      echo -e "  ${GREEN}✅${NC} $del → $PARENT_REQ: valid back-link"
    else
      echo -e "  ${RED}❌${NC} $del → $PARENT_REQ: parent requirement NOT found in requirements.md"
      ((ERRORS++))
    fi
  fi
done

echo ""
echo "─────────────────────────────────────────────────────"

# Summary
TOTAL_REQ=$(echo "$REQUIREMENTS" | wc -w)
TOTAL_DEL=$(echo "$DELIVERABLES" | wc -w)

if [[ $TOTAL_REQ -eq 0 && $TOTAL_DEL -eq 0 ]]; then
  echo -e "${YELLOW}⚠️  No requirements or deliverables found (empty tables?)${NC}"
  exit 2
fi

echo "Summary:"
echo "  Requirements found: $TOTAL_REQ ($REQUIREMENTS)"
echo "  Deliverables found: $TOTAL_DEL ($DELIVERABLES)"
echo "  Errors: $ERRORS"
echo "  Warnings: $WARNINGS"
echo ""

if [[ $ERRORS -eq 0 && $WARNINGS -eq 0 ]]; then
  echo -e "${GREEN}✅ All R↔D links valid!${NC}"
  exit 0
elif [[ $ERRORS -eq 0 ]]; then
  echo -e "${YELLOW}⚠️  Links valid but $WARNINGS warning(s)${NC}"
  exit 0
else
  echo -e "${RED}❌ Linking errors found (see above)${NC}"
  exit 1
fi
