# Test Plan: Pi Session & Bash Process Billing Interaction

## Goals
1. Verify whether multi-bash-call sessions = single billing event or multiple.
2. Test if model switching mid-session affects billing (still single event or splits?).
3. Compare single session with multiple sessions.
4. Understand bash process lifetime patterns and billing implications.

## Prerequisites
- `copilot-billing` skill deployed (to check daily breakdown).
- Clean baseline: Check today's request count before tests.
- All tests run on the same calendar day for easy tracking.
- Use `--daily` flag to see per-day breakdown.

## Test Suite

### **Test 1: Single Session, Sequential Bash Calls**
**Purpose:** Verify if multiple bash calls in one session = 1 billing event.

```bash
# Establish baseline for today
node ~/.pi/agent/skills/copilot-billing/usage.js --daily

# Run test
pi --model gpt-4o "Run these bash commands sequentially:
1. echo 'Test 1'
2. sleep 2 && echo 'Test 2'
3. ls -la /tmp | head -5"
```

**Expected:** 1 billing event (3 bash calls within 1 prompt).
**Check after:** `usage.js --daily` → should see +1 request for GPT-4o.

---

### **Test 2: Single Session, Model Switch Between Bash Calls**
**Purpose:** Test if model switching mid-session still = 1 billing event.

```bash
pi --model gpt-4o "
Step 1 (gpt-4o): Run this bash: echo 'Step 1 complete'

Now switch model to claude-haiku-4.5

Step 2 (haiku): Run this bash: echo 'Step 2 complete'

Now switch to claude-opus-4.7

Step 3 (opus): Run this bash: echo 'Step 3 complete'
"

# Alternative: Use /model command if available
pi --model gpt-4o "Step 1 bash test"
# Then in same session:
# /model claude-haiku-4.5
# More prompts with haiku
# /model claude-opus-4.7
# More prompts with opus
```

**Expected:** 1 billing event (model switches mid-session shouldn't create new events).
**Check after:** Should see breakdown showing 1 request each for all 3 models, but logged as single session.

---

### **Test 3: Multiple Sequential Sessions**
**Purpose:** Verify if separate `pi` invocations = separate billing events.

```bash
pi --model gpt-4o "bash: echo 'Session 1'"
pi --model claude-haiku-4.5 "bash: echo 'Session 2'"
pi --model claude-opus-4.7 "bash: echo 'Session 3'"
```

**Expected:** 3 billing events (separate sessions = separate prompts).
**Check after:** Should see +1 request for each model.

---

### **Test 4: Single Bash Call with Multiple Chained Commands**
**Purpose:** Compare bash chains vs separate bash calls in one session.

**Variant A: Chained in single bash call**
```bash
pi --model gpt-4o "Run: echo 'A' && sleep 1 && echo 'B' && sleep 1 && echo 'C'"
```

**Variant B: Separate bash calls in one session**
```bash
pi --model gpt-4o "
Run bash: echo 'A'
Then bash: sleep 1 && echo 'B'
Then bash: sleep 1 && echo 'C'
"
```

**Expected:** Both = 1 billing event (same session), but timing/resource usage may differ.
**Check after:** Both should show +1 request for same model.

---

### **Test 5: Long-Running Process vs Multiple Short Processes**
**Purpose:** Understand if process duration affects billing.

**Variant A: One long process**
```bash
pi --model gpt-4o "bash: for i in {1..10}; do echo $i; sleep 1; done"
```

**Variant B: Multiple quick processes**
```bash
pi --model gpt-4o "
bash: for i in {1..5}; do echo $i; done
bash: sleep 5
bash: for i in {6..10}; do echo $i; done
"
```

**Expected:** Both = 1 billing event (duration shouldn't matter).
**Check after:** Both should show +1 request.

---

### **Test 6: Tool Call Combinations**
**Purpose:** Test if mixing read/write/bash in one session affects billing.

```bash
pi --model gpt-4o "
1. Read this file: /etc/hosts
2. Bash: echo 'test' | wc -c
3. Write to /tmp/test.txt: 'hello world'
4. More bash: cat /tmp/test.txt
5. Final read: /tmp/test.txt
"
```

**Expected:** 1 billing event (all tool calls within one session/prompt).
**Check after:** Should show +1 request for model.

---

### **Test 7: Error Handling**
**Purpose:** Test if errors/retries affect billing.

**Variant A: Command fails**
```bash
pi --model gpt-4o "bash: false && echo 'wont run' || echo 'failed'"
```

**Variant B: Pi retries (if applicable)**
```bash
pi --model gpt-4o "bash: this_command_does_not_exist"
```

**Expected:** Still = 1 billing event (error doesn't create new billing).
**Check after:** Should show +1 request despite error.

---

### **Test 8: Parallel Bash Processes**
**Purpose:** Test if background/parallel processes matter.

```bash
pi --model gpt-4o "
bash: 
  echo 'Process 1' &
  echo 'Process 2' &
  wait
"
```

**Expected:** 1 billing event (single bash call, even with parallelization).
**Check after:** Should show +1 request.

---

## Key Takeaways
These tests will comprehensively validate how different session configurations and tool usage patterns affect GitHub Copilot billing. Observations from this suite can be used to optimize tool integration within pi and refine the billing skill to handle edge cases effectively.