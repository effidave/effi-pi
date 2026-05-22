---
name: copilot-billing
description: Check your GitHub Copilot premium request usage and billing information. View current month usage with pricing breakdown in a clean table format.
---

# Copilot Billing

Check your personal GitHub Copilot premium request usage and billing information via the GitHub API.

## Setup

Requires a fine-grained personal access token (PAT) with user "Plan" read permission:

1. Go to https://github.com/settings/tokens?type=beta
2. Click "Generate new token"
3. Name it "Copilot Billing" or similar
4. Under **Account permissions**, find **"Plan"** and grant **read-only** access
5. Copy the generated token
6. Add to your shell profile (~/.profile, ~/.zprofile, or $PROFILE for PowerShell):
   ```bash
   export GITHUB_PLAN_TOKEN="github_pat_xxxxxxxxxxxx"
   ```
7. Reload your shell or run `source ~/.profile`

Then install dependencies (one-time):

```bash
cd {baseDir}
npm install
```

## Usage

Check your current month usage:
```bash
{baseDir}/usage.js
```

Check a specific month:
```bash
{baseDir}/usage.js --month 3 --year 2025
```

Check daily breakdown for the current month:
```bash
{baseDir}/usage.js --daily
```

Check daily breakdown for a specific month:
```bash
{baseDir}/usage.js --month 3 --year 2025 --daily
```

Check another user's usage (if you have admin access):
```bash
{baseDir}/usage.js --user username --month 2 --year 2025
```

### Options

- `--user USERNAME` - GitHub username to check (default: effidave)
- `--month N` - Month 1-12 (default: current month)
- `--year YYYY` - Year (default: current year)
- `--daily` - Show daily breakdown for each day of the month
- `--help` - Show help

## Output Format

Clean table sorted by usage (highest first), showing which models consumed your quota:

```
Copilot Premium Request Usage - May 2026 (@effidave)

━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Model                         SKU                           Requests    Price/Req   Gross Amount   Discount    Billed Amount
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
Claude Opus 4.7               Copilot Premium Request       4290.00     $0.0400     $171.60        $59.71      $111.89
GPT-5.5                       Copilot Premium Request       1162.50     $0.0400     $46.50         $0.00       $46.50
Claude Sonnet 4.6             Copilot Premium Request       269.00      $0.0400     $10.76         $0.28       $10.48
Auto: GPT-5.3-Codex           Copilot Premium Request       90.00       $0.0400     $3.60          $0.00       $3.60
Claude Haiku 4.5              Copilot Premium Request       36.30       $0.0400     $1.45          $0.01       $1.44
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━
TOTAL                                                                               $236.96        -$60.00     $176.96
```

### What the columns mean

- **Model** — Which AI model handled these requests (Claude Opus 4.7, GPT-5.5, etc). Prefix `Auto:` means it was auto-selected rather than explicitly chosen.
- **SKU** — The billing category (usually `Copilot Premium Request`, sometimes `Copilot Cloud Agent`)
- **Requests** — How many requests used this model (each request = one count toward billing)
- **Price/Req** — Base price per request ($0.04 for most, may vary by product)
- **Gross Amount** — Total before discounts (Requests × Price/Req)
- **Discount** — Credits or discounts applied to this model's usage
- **Billed Amount** — Final amount after discounts (what you pay)

### Insights for model routing

- **Expensive models dominate requests** — Claude Opus used 4,290 of 6,019 total requests (71%). Haiku used only 36 (0.6%).
- **Some models get discounts** — Claude Opus 4.7 received $59.71 off (34.7% discount). Others receive no discount.
- **All models cost $0.04 per request** at the base rate — The billing difference is in request volume, not per-request price.
- **For cost optimization** — Route simple tasks to cheap models (Haiku, GPT-4o, etc.) to reduce total requests. Reserve expensive models (Opus, Sonnet) for genuinely complex tasks.

## Daily Breakdown

Use the `--daily` flag to see usage broken down by day:

```bash
{baseDir}/usage.js --daily
```

This shows:

1. **Daily Totals** - A line for each day showing requests and billed amount
2. **Model Usage Across All Days** - Aggregate model breakdown for the entire month

### Use cases

- **Identify high-usage days** - See which days you spent the most on Copilot
- **Track trends** - Monitor if usage increases or decreases through the month
- **Correlate with coding activity** - Match billing spikes with development sprints
- **Model switching impact** - After testing model switches, see day-by-day effect on billing

## Cache-First Approach (Preferred)

Before calling the GitHub API, check whether the **billing-footer extension** has already written a fresh log for today:

```
~/.pi/agent/extensions/billing-footer/logs/YYYY-MM-DD.json
```

The extension fetches and saves billing data automatically (every 1 minute while pi is running), so the log is usually up to date. Reading from disk is instant and avoids an extra API call.

### How to check the cache first

```bash
python3 -c "
import json, os, datetime
logdir = os.path.expanduser('~/.pi/agent/extensions/billing-footer/logs')
today = datetime.date.today().isoformat()
path = os.path.join(logdir, today + '.json')
if os.path.exists(path):
    d = json.load(open(path))
    items = d['monthly']['usageItems']
    total = sum(i['netAmount'] for i in items)
    print(f'Cached at {d[\"fetchedAt\"]} — monthly billed: \${total:.2f}')
    print(json.dumps(items, indent=2))
else:
    print('No cache for today — call the API')
"
```

If today's file exists and `fetchedAt` is recent enough, use it. Only call the GitHub API if:
- The log file does not exist for today, or
- The user explicitly asks for a live/fresh fetch.

Each log file contains:
- `date` — YYYY-MM-DD
- `fetchedAt` — ISO 8601 timestamp of when the extension fetched the data
- `monthly` — full raw API response for the monthly aggregate
- `daily` — full raw API response for today's daily breakdown

The extension keeps the **7 most recent daily files** (rolling window).

## Troubleshooting

### "Error: Access denied (403)"

Your token doesn't have the required "Plan" permission. Check your fine-grained token settings:

1. Go to https://github.com/settings/tokens
2. Find your token and click **Edit**
3. Scroll to **Account permissions**
4. Make sure **"Plan"** is set to **read-only** (not disabled)
5. Save and try again

### "Error: GITHUB_PLAN_TOKEN environment variable not set"

Set your token in your shell profile and restart:

```bash
export GITHUB_PLAN_TOKEN="your-token-here"
```

Then reload your shell:

```bash
source ~/.profile  # bash/zsh
# or reload PowerShell
```

## More Information

- [GitHub Copilot Premium Requests docs](https://docs.github.com/en/billing/concepts/product-billing/github-copilot-premium-requests)
- [GitHub PAT permissions](https://docs.github.com/en/rest/authentication/permissions-required-for-fine-grained-personal-access-tokens)
- [GitHub Billing settings](https://github.com/settings/billing)
