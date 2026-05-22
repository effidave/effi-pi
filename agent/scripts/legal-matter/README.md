# Legal Matter Reconciliation -- Workflow

A `pi -p` print-mode consolidation agent that reconciles incoming legal correspondence against a per-matter context file.

---

## Prerequisites

- pi installed and on PATH (`pi --version` works)
- role-switcher extension loaded (in `~/.pi/agent/settings.json` or via `-e` flag)
- pandoc installed (for .docx conversion): `pandoc --version`

---

## Setup

### 1. Initialise a matter

```bash
~/.pi/agent/scripts/legal-matter-init.sh smith-v-acme-2026
```

This creates:
```
~/legal-matters/smith-v-acme-2026/
  matter.json      -- edit with parties and key dates
  context.md       -- edit with initial matter context
  inbox/           -- drop incoming EMLs here
  processed/       -- EMLs moved here after reconciliation
  transcripts/     -- meeting transcripts (markdown)
  attachments/     -- document attachments (markdown or .docx)
  changes/         -- pending-YYYY-MM-DD.md files (staging area)
  locks/           -- lock file (managed automatically)
```

### 2. Edit the scaffolded files

Edit `matter.json` and `context.md` before the first reconciliation run. The `context.md` is your ground truth -- fill in what you know about the matter.

---

## Adding correspondence

| Input type | Where to put it |
|---|---|
| Incoming email | Export as EML, drop in `inbox/` |
| Meeting transcript | Save as markdown, drop in `transcripts/` |
| .docx document | Drop in `attachments/` -- agent auto-converts |
| .md document | Drop in `attachments/` directly |

The agent processes new files (by mtime) since `lastReconciledAt` in matter.json.

---

## Running a reconciliation

```bash
pi -p --no-session --role legal-matter-reconcile "reconcile matter smith-v-acme-2026"
```

The agent runs 4 phases (orient, gather, reconcile, stage) and exits. It writes:
- `changes/pending-YYYY-MM-DD.md` -- proposed changes for your review
- `correspondence-recent.md` -- last 10 emails (auto-derived, updated each run)

It moves processed EMLs from `inbox/` to `processed/` and updates `matter.json.lastReconciledAt`.

---

## Reviewing changes

Read the pending file:
```bash
cat ~/legal-matters/smith-v-acme-2026/changes/pending-2026-05-19.md
```

Items are tagged:
- `[ADDITION]` -- new fact to add to context.md
- `[CONTRADICTION]` -- conflict with existing context (you decide resolution)
- `[ACTION]` -- something you need to do
- `[DECISION]` -- something you need to decide before proceeding

**Apply changes manually** to context.md, then mark the pending file as applied:
```bash
mv ~/legal-matters/smith-v-acme-2026/changes/pending-2026-05-19.md \
   ~/legal-matters/smith-v-acme-2026/changes/applied-2026-05-19.md
```

The agent never touches context.md. You own it.

---

## Loading matter context in a working session

To use the matter context in an interactive pi session:

```bash
pi --role legal-matter-reconcile  # NOT this -- this loads the consolidation role
```

For v0.1, load context.md manually at session start:
```
Read ~/legal-matters/smith-v-acme-2026/context.md and use it as context for this session.
```

(A dedicated "matter-working" role that auto-loads context.md is a v0.2 enhancement.)

---

## Manual smoke test

```bash
# 1. Scaffold a test matter
~/.pi/agent/scripts/legal-matter-init.sh test-matter-smoketest

# 2. Edit matter.json (set name, parties)
# matter.json is already created; minimal edits OK for a smoke test

# 3. Create a test EML in inbox/
cat > ~/legal-matters/test-matter-smoketest/inbox/test-email.eml << 'EOF'
From: Alice Smith <alice@example.com>
To: Bob Jones <bob@example.com>
Date: Mon, 19 May 2026 10:00:00 +0000
Subject: Budget approval
Message-ID: <test-001@example.com>

Hi Bob,

Please confirm that the budget cap for this matter is GBP 75,000.

Thanks,
Alice
EOF

# 4. Run reconciliation
pi -p --no-session --role legal-matter-reconcile "reconcile matter test-matter-smoketest"

# 5. Verify outputs
ls ~/legal-matters/test-matter-smoketest/changes/   # should show pending-*.md
ls ~/legal-matters/test-matter-smoketest/processed/ # should show test-email.eml
cat ~/legal-matters/test-matter-smoketest/matter.json # lastReconciledAt should be updated
cat ~/legal-matters/test-matter-smoketest/changes/pending-*.md

# 6. Re-run (should be idempotent -- no new pending items)
pi -p --no-session --role legal-matter-reconcile "reconcile matter test-matter-smoketest"
# pending file should be empty or not created

# 7. Clean up
rm -rf ~/legal-matters/test-matter-smoketest
```

---

## Known limitations (v0.1)

- **Manual apply**: pending changes are staged; you apply them to context.md manually.
- **Manual invocation only**: no automated trigger on inbox/ -- you run the reconciliation command when needed.
- **No Slack/Teams**: only EML (email) + markdown transcripts + .docx/markdown attachments.
- **No sensitivity classification**: all matter files are treated equally; keep them out of git (the init script writes a .gitignore but verify your setup).
- **pandoc required for .docx**: if pandoc is not available, drop pre-converted .md files in attachments/.
- **Path: forward slashes**: always use `C:/Users/DavidSant/` style paths, not backslashes, when interacting with the pi shell.

---

## Deferred to v0.2

- Automated trigger when new EML lands in inbox/
- `/matter <slug> reconcile` slash command from within an existing pi session
- Auto-apply for unambiguous [ADDITION] items
- Matter working session role (auto-loads context.md)
- Multiple-matter dashboard
- Sensitivity classification for confidential correspondence
