#!/usr/bin/env bash
# legal-matter-init.sh -- scaffold a new legal matter directory
# Usage: ~/.pi/agent/scripts/legal-matter-init.sh <matter-slug>
# Example: ~/.pi/agent/scripts/legal-matter-init.sh smith-v-acme-2026

set -euo pipefail

SLUG="${1:?Usage: legal-matter-init.sh <matter-slug>}"

# Validate slug: alphanumeric + hyphens only
if ! [[ "$SLUG" =~ ^[a-zA-Z0-9-]+$ ]]; then
  echo "Error: slug must be alphanumeric with hyphens only (e.g. smith-v-acme-2026)" >&2
  exit 1
fi

BASE="$HOME/legal-matters/$SLUG"

if [[ -d "$BASE" ]]; then
  echo "Error: matter directory already exists at $BASE" >&2
  exit 1
fi

mkdir -p "$BASE/inbox" \
         "$BASE/processed" \
         "$BASE/transcripts" \
         "$BASE/attachments" \
         "$BASE/changes" \
         "$BASE/locks"

cat > "$BASE/matter.json" << EOF
{
  "id": "$SLUG",
  "name": "EDIT THIS: Descriptive matter name",
  "parties": {
    "client": "EDIT THIS: Client name",
    "counterparty": "EDIT THIS: Counterparty name"
  },
  "keyDates": {
    "instructionReceived": null,
    "responseDeadline": null,
    "nextReview": null
  },
  "status": "active",
  "lastReconciledAt": null
}
EOF

cat > "$BASE/context.md" << 'CONTEXT_EOF'
# Matter: EDIT THIS -- Descriptive matter name

**Status**: Active
**Parties**: client (client), counterparty (counterparty)
**Key dates**:
- Instruction received: EDIT THIS
- Response deadline: EDIT THIS
**Last reconciled**: (not yet reconciled)

---

## Strategy

(Add strategy notes here -- one bullet per strategic decision with ISO date and source)

---

## Constraints and commitments

(Add constraints and budget commitments here)

---

## Pending decisions

(The reconciliation agent will add pending decisions/actions here via the pending file.
You apply them manually after review.)

---

## Key stakeholders

| Name | Role | Last contact |
|---|---|---|
| ... | ... | ... |
CONTEXT_EOF

cat > "$BASE/.gitignore" << 'GITIGNORE_EOF'
# Legal matter -- do not commit to version control
*
GITIGNORE_EOF

echo ""
echo "Matter scaffolded at: $BASE"
echo ""
echo "Next steps:"
echo "  1. Edit $BASE/matter.json (name, parties, key dates)"
echo "  2. Edit $BASE/context.md (initial context)"
echo "  3. Drop EML files in $BASE/inbox/"
echo "  4. Run: pi -p --no-session --role legal-matter-reconcile \"reconcile matter $SLUG\""
echo ""
echo "See ~/.pi/agent/scripts/legal-matter/README.md for full workflow."
