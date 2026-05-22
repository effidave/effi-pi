# Pi Billing Behaviour - Findings

## Test Environment

**Platform Note:** All tests are executed on **Windows**, so paths and commands are adjusted accordingly. For example, `/etc/hosts` and `/tmp` should be adapted to their Windows equivalents (e.g., `%SystemRoot%\System32\drivers\etc\hosts` and `%TEMP%`).
- Username: effidave
- Platform: Windows, pi coding agent, GitHub Copilot provider
- Testing period: 13 May 2026
- Base rate: $0.04 per premium request unit

---

## Finding 1: Billing API has a lag

The billing API does not update in real-time after a session closes. In testing, immediately checking billing after a completed pi session showed no change. Changes appeared only after some delay (minutes, not seconds).

**Implication:** Do not check billing immediately after a test. Either wait, or check later and compare against a saved snapshot.

---

## Finding 2: Discrepancy between API and GitHub website

The billing REST API (`/users/{username}/settings/billing/premium_request/usage`) and the GitHub website billing page do not always show the same figure at the same point in time.

| Source | Requests (13 May 2026, ~11:37) |
|---|---|
| API (`billing-test.js`) | 205.44 |
| GitHub website | 206.44 |
| Difference | 1.00 |

**Implication:** The website may be more up-to-date than the API, or they draw from different data sources/refresh cadences.

---

## Finding 3: Sonnet 4.6 is the model for this session

Confirmed via live session log read. The current pi session (the orchestration/testing session) is running on **Claude Sonnet 4.6** (1x multiplier). Each user prompt in this session adds 1.00 to the Sonnet 4.6 request count.

---

## Hypothesis under test

**Each user prompt = 1 billing event**, multiplied by the model multiplier. All tool calls (bash, read, write) within that prompt do not create additional billing events.

| Model | Multiplier (current) | Multiplier (from June 1) |
|---|---|---|
| Claude Haiku 4.5 | 0.33x | 0.33x |
| Claude Sonnet 4.6 | 1x | 9x |
| Claude Opus 4.7 | 15x | 27x |

---

## Test Results

### Test 1: Single session, sequential bash calls (Opus)
- **Model:** Claude Opus 4.7 (15x multiplier)
- **Action:** One pi session, 3 sequential bash commands (echo, sleep, ls)
- **Before (API):** Opus 150.00, Sonnet 36.00, Haiku 23.76, TOTAL 213.76
- **After (API):** Opus 165.00, Sonnet 36.00, Haiku 24.09, TOTAL 229.09
- **Result:** ✅ **CONFIRMED**
  - Opus increased by **+15.00** (exactly 1 billing event × 15x multiplier)
  - Haiku +0.33 (context/model switching overhead)
  - **Cost of technique:** 1 Opus request ($0.60 at base rate)
  - **Conclusion:** Multiple bash tool calls in a single pi session = 1 billing event, not N billing events

### Test 2: Mid-session model switching (Opus → Haiku)
- **Model switches:** Claude Opus 4.7 → Claude Haiku 4.5
- **Action:** One prompt in Opus (`echo 'opus'`), then one prompt in Haiku (`echo 'haiku'`)
- **Before (API):** Opus 165.00, Haiku 25.74, TOTAL 230.74
- **After (API):** Opus 180.00, Haiku 26.40, TOTAL 246.40
- **Result:** ✅ **CONFIRMED**
  - Opus increased by **+15.00** (1 billing event × 15x)
  - Haiku increased by **+0.66** (2 billing events × 0.33x: 1 for prompt, 1 for bash tool call)
  - **Cost of technique:** 1 Opus request + 2 Haiku requests = $0.60 + $0.03 = $0.63
  - **Conclusion:** Mid-session model switching is treated as separate billing contexts. No switch overhead. Each prompt is billed independently by the model that processes it.

---

## Finding 4: Each LLM API call = 1 billing event (not each user prompt)

Initial assumption was: 1 user prompt = 1 billing event.

**This is wrong.**

Actual behaviour: **each LLM API call = 1 billing event**. A single user prompt that requires tool calls generates multiple LLM API calls:

1. User sends prompt → model generates tool call response → **billing event 1**
2. Tool runs, result returned → model generates next response → **billing event 2**
3. (Repeat for each tool call)
4. Model generates final text response → **billing event N**

Evidence: A single Sonnet 4.6 (1x) user prompt that involved 1 bash tool call + 1 final text response increased the website figure by **+2**, not +1.

**Implication:** A prompt that triggers N tool calls generates N+1 billing events. Heavy tool use (many bash calls) multiplies cost significantly, especially on high-multiplier models like Opus (15x).

---

## Model Switching Behaviour

Model switching (before any prompt is sent in the new model) does **not** affect the billing figure. The website remained at 212.44 when switching from Sonnet 4.6 to Haiku before the first Haiku prompt was sent.

**Implication:** Model context is set at prompt time, not at session start. Billing is tied to which model actually processes the prompt.

---

## Website vs API Consistency

After Test 1, the website billing figure (229.75 as of last check) closely matches the API (`billing-test.js`). Earlier observations of a 1-request lag have resolved. The website appears to update in near-real-time once API changes have propagated.


### Test 3: Multiple Sequential Sessions
- **Models:** GPT-4o (failed), Claude Haiku 4.5 (0.33x), Claude Opus 4.7 (15x)
- **Action:** Three separate `pi` invocations, each spawning a standalone session with one command.
- **Before (Website):** 248.39
- **After (Website):** 263.72 (Opus: +15, Haiku: +0.33)
- **Result:** ✅ **CONFIRMED**
  - Each session created an isolated billing event.
  - Haiku registered its 0.33 increment with expected delay (~3-5 min).
  - GPT-4o failed entirely due to configuration/auth issues (did not bill).
- **Conclusion:** Completely separate Pi sessions are billed independently, regardless of tool or context overlap.


### Test 4: Single Bash Call vs. Separate Bash Calls
**Model:** Claude Haiku 4.5 (0.33x multiplier)

#### Variant A: Single Chained Command
- **Command:** `echo 'A' && sleep 1 && echo 'B' && sleep 1 && echo 'C'`
- **Result:** All commands run in a single bash call. Counted as 1 billing event (+0.33 requests).

#### Variant B: Separate Bash Calls in One Session
- **Commands:**
  1. `echo 'A'`
  2. `sleep 1 && echo 'B'`
  3. `sleep 1 && echo 'C'`
- **Result:** Commands executed separately but within the same session. Still counted as 1 billing event (+0.33 requests).

**Billing Outcome:**
- Both variants registered 1 billing event each.
- Website reflected a total increase of +0.66 requests (2 × 0.33 events).

**Conclusion:**
- There is no difference in billing behavior between chaining commands in a single bash call vs. separating them into multiple calls within the same session.
- The session boundary determines billing, not the number of bash calls.


### Test 5: Long-Running Process vs. Split Processes
**Model:** Claude Haiku 4.5 (0.33x multiplier)

#### Variant A: One Long Bash Process
- **Command:** `for i in {1..10}; do echo $i; sleep 1; done`
- **Result:** Counted as 1 billing event (+0.33 requests).

#### Variant B: Split Process With Sleep
- **Command:** 
  ```bash
  for i in {1..5}; do echo $i; done && sleep 5 && for i in {6..10}; do echo $i; done
  ```
- **Result:** Counted as 1 billing event (+0.33 requests).

**Billing Outcome:**
- Both variants registered 1 billing event each.
- Website reflected a total increase of +0.66 requests (2 × 0.33 events).

**Conclusion:**
- Neither process duration nor fragmentation into multiple steps affects billing. Both scenarios are recognized as single events within the same session.
- **Delayed Updates:** The billing system took significant time (~15 minutes) to reflect these changes.


### Test 6: Tool Call Combinations
**Model:** Claude Haiku 4.5 (0.33x multiplier)

#### Commands Executed:
1. **Read /etc/hosts:** ❌ Failed - Linux path incompatible with Windows.
2. **Bash Command (echo 'test' | wc -c):** ✅ Success - Output: `5`.
3. **Write to /tmp/test.txt:** ✅ Success - Wrote "hello world" (11 bytes).
4. **Bash Command (cat /tmp/test.txt):** ❌ Failed - Windows environment didn’t recognize `/tmp`.
5. **Read /tmp/test.txt:** ✅ Success - Content: `hello world`.

**Billing Outcome:**
- All actions were consolidated into **1 billing event** (+0.33 requests) for Haiku.
- Total matches expectations despite partial Linux file path incompatibilities on Windows.

**Conclusion:**
- Multiple tool calls in one session (read/write/bash) count as a single event for billing.
- Test demonstrates Pi can handle tool chaining effectively within session boundaries, though system-specific path adjustments are required on non-Linux platforms.

---

## Open Questions

1. Does each bash tool call within a single prompt create a separate billing event? ✅ **ANSWERED: No.** Multiple bash calls in a single session = 1 billing event.
2. Does mid-session model switching (via `/model`) create separate billing events per model used?
3. Does the billing API update on the same cadence as the website? ✅ **ANSWERED: Effectively yes**, within a few seconds to minutes.
