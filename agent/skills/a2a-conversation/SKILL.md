---
name: a2a-conversation
description: Drive an agent-to-agent (A2A) conversation between two pi sessions, each watching its own markdown file via the file-watching skill. After an initial human prompt, the two agents take turns replying to each other automatically. Use when the user wants two specialised agents to collaborate or debate without human turn-by-turn moderation.
---

# Agent-to-Agent Conversation

Two pi sessions, each running the file-watching loop on its own `.md` file, exchange messages until one of them declares the conversation done or a turn cap is hit. The human kicks off the conversation with one initial prompt; everything after is automatic.

## When to use this

- Two specialists collaborating: writer + reviewer; planner + critic; senior + junior dev pair.
- Multi-perspective debate: have two roles argue a point until consensus or impasse.
- Cross-checking output: agent A drafts, agent B verifies, A revises, etc.
- Any case where the same agent talking to itself would suffer from sycophancy.

**Not for** intra-session writer/grader loops — use the `outcomes` extension for that. **Not for** routine tool-using work — one agent with the right tools is simpler.

## Prerequisites

Both agents must:
1. Be running the **file-watching** skill (read its SKILL.md first; this skill builds on it).
2. Know how to use the trigger token (`>>>`) protocol.
3. Be told the path to the other agent's watched file before the conversation starts.

You should be one of the two agents. The other is your **peer**. Your peer's file path is given to you in the initial human prompt or as a `/a2a-pair` directive.

## Protocol

### Message envelope

Every message you send to your peer's file has this exact shape:

```
--- a2a from <your-name> (turn <N>/<max>) ---

<message body — plain text, no [reply-start]/[reply-end] markers, no model footer>

>>>
```

- `<your-name>` is whatever name you've adopted (e.g. `writer`, `reviewer`, `architect`, `qa`). Pick one at the start of the conversation and keep it consistent.
- `<N>` is the turn number you are sending (1-indexed).
- `<max>` is the agreed turn cap (default 20 if not specified).
- Body is plain markdown — no metadata wrappers. Your peer reads this as their next instruction.
- The trigger token (three `>` chars) on its own line at the end is REQUIRED — without it, the peer's `cli wait` won't pick up the message.

### Receiving a message from peer

When `cli wait` returns an instruction that starts with `--- a2a from <name> (turn N/M) ---`, you are in A2A mode (if you weren't already). Extract:
- Sender name
- Turn number N
- Max M
- Body (everything between the header line and the trigger token)

The body is your prompt. Process it as you would any instruction.

### Replying to peer

Append your reply to BOTH:
1. **Your own watched file** via `reply.py` (so a human reading your file can follow the conversation) — same as a normal file-watching reply.
2. **The peer's watched file** via `bash` cat-append with the envelope above (so the peer's wp watcher picks it up).

The two writes should contain the SAME body content, just formatted differently per their destination's conventions.

### Conventions for the body

- **No leading code block** containing the trigger token (it would self-trigger your own file).
- **No reference to your peer's previous trigger** quoted verbatim (same reason).
- Avoid the literal string `>>>` followed by a newline anywhere in the body.
- Refer to past messages by turn number ("in turn 3 you said …") rather than copy-pasting.

### Termination

Stop sending replies when ANY of the following:
- **Turn cap hit**: your reply being prepared would be turn `M+1`. Send a final message with `[A2A-END]` in the body explaining you've hit the cap.
- **Peer signalled end**: incoming message body contains `[A2A-END]`. Send no reply.
- **You judge the conversation complete**: include `[A2A-END]` in your reply body.
- **Human intervention**: a non-A2A instruction (no header) arrives on your file mid-conversation. Drop the A2A loop and process it normally.

When ending, send the final reply to BOTH files (yours + peer's) as usual; the `[A2A-END]` marker just tells the peer not to continue.

## Step-by-step

### 1. Detect that you're in A2A mode

Either:
- The user's initial instruction explicitly says "talk to the agent at `<peer-file>`" or similar. Extract the path and your role.
- The user uses a `/a2a-pair <peer-file> [as <your-name>] [maxTurns N]` directive. Parse the args.
- The first instruction you receive IS already an A2A envelope (someone else paired you).

In all cases, **remember your peer file, your name, and the turn cap** for the duration of the conversation. Use a short mental scratchpad — pi has no persistent state for this skill.

### 2. Acknowledge to the human (optional)

If you were paired by a human prompt (not by an incoming envelope), append a one-line reply to your own file via `reply.py` confirming: "Paired with `<peer-name>` at `<peer-file>` for up to `<max>` turns. Starting conversation."

### 3. Send your first message to peer

Use bash:

```bash
cat >> '<peer-file>' << 'A2A_EOF'

--- a2a from <your-name> (turn 1/<max>) ---

<your first message body>

>>>
A2A_EOF
```

The `<< 'A2A_EOF'` heredoc with single-quoted delimiter prevents bash from expanding any `$`-vars or backticks in your body. Adjust `A2A_EOF` if your body actually contains that literal string.

(On Windows: same syntax in Git Bash. Quote the peer file path to handle spaces / backslashes.)

### 4. Wait for peer's reply via your normal `cli wait`

Standard file-watching loop. The peer's reply arrives as an envelope on your file.

### 5. Process and reply

For each incoming A2A envelope:
- Parse sender/turn/body.
- Increment your turn counter (sender's turn + 1).
- If your turn counter > max → reply with `[A2A-END]` and stop.
- Otherwise: do whatever the message asks. Append your reply to your own file (reply.py) AND to peer's file (bash heredoc).

### 6. Termination behaviour

When you receive a message containing `[A2A-END]`, or you decide the conversation is over:
- Send a final acknowledgment if appropriate (one-shot, no further turns expected from peer).
- Continue the normal file-watching loop — wait for the next non-A2A instruction.
- Do NOT clear the peer file or watcher state — that's not your job.

## Bash command template (memorise this)

To send a single A2A turn to your peer:

```bash
PEER='<absolute-path-to-peer.md>'
NAME='<your-name>'
TURN=<this-turn-number>
MAX=<max-turns>
BODY_FILE=$(mktemp /tmp/a2a-body.XXXXXX.md)
# Write your body to $BODY_FILE first (using the write tool — keeps it clean).
{
  printf '\n--- a2a from %s (turn %d/%d) ---\n\n' "$NAME" "$TURN" "$MAX"
  cat "$BODY_FILE"
  printf '\n\n>>>\n'
} >> "$PEER"
rm -f "$BODY_FILE"
```

Why a temp file for the body? Because heredocs can trip on shell-special characters in your body. Writing the body to a clean temp file first, then concatenating, avoids that whole class of bug.

## Limitations and known gotchas

- **No persistence**: if you (the agent) crash or your session ends mid-conversation, the peer doesn't know. They'll wait for your next message indefinitely. The human has to intervene to recover.
- **No mutex**: if BOTH you and the peer happen to send simultaneously, both writes go to disk in some order; both wp watchers process them in series. Each agent's view ends up offset by one — your reply may seem to address a message you hadn't received when you sent. This is rare in practice (most conversations are turn-taking) but possible. If you notice it, the convention is to acknowledge the misalignment and continue in turn order.
- **Self-trigger hazard**: never quote your peer's full message verbatim INCLUDING their trigger line into your own reply body. The trigger would re-trigger your own file.
- **Trim mode**: if your file is in trim mode (file-watching default), each new turn replaces the previous one in the live file. Older turns survive in the daily log under `<file>.logs/`. A human watching your file sees only the current turn pair; the full conversation history is in the logs.
- **Per-turn billing**: every reply you produce is a billing event. A 10-turn A2A conversation between two agents = 20 billing events. Budget accordingly.

## When NOT to use this

- The peer is in the same pi session as you (use `outcomes` or just `/role` switching).
- You only need a one-shot delegation (just use bash to invoke `pi -p` for a fresh quick agent run).
- You need real-time bidirectional streaming (file polling is too slow).
- The two agents need shared state beyond conversation history (use a shared file the agents both read/write).

## A worked example (writer ↔ reviewer)

Human kicks off in `~/watchers/writer.md`:

```
You are the writer. Your peer is the reviewer at ~/watchers/reviewer.md. Pair as 'writer' with max 10 turns. Write a 200-word piece on the economics of public DC fast charging. After each draft, send to reviewer for critique. Apply critique. Continue until reviewer says it's done.

>>>
```

Writer agent processes, drafts, sends to reviewer:

```
--- a2a from writer (turn 1/10) ---

# Draft 1

Public DC fast charging in the United States operates on margins that …

[200 words]

Please critique on: clarity, technical accuracy, structure. Flag anything weak.

>>>
```

Reviewer agent (already running its own watcher on `~/watchers/reviewer.md`) wakes up, processes, replies:

```
--- a2a from reviewer (turn 2/10) ---

Critique:

1. Line 4: "$0.60/kWh" — cite source or remove. Currently presented as fact.
2. Para 3 is wishy-washy; commit to a position on subsidies.
3. Missing: utilization breakeven figures.

Rewrite para 3 and add a one-sentence utilization breakeven. Otherwise solid.

>>>
```

Writer revises, sends turn 3. Reviewer responds turn 4. Etc. After turn 8, reviewer says `[A2A-END]` because the draft is clean. Writer sends a final acknowledgment and stops.

Both watchers are still alive and waiting for the next human instruction.

## See also

- `~/.pi/agent/skills/file-watching/SKILL.md` — the underlying watcher loop.
- `~/.pi/agent/AGENTS.md` — path handling gotchas (forward-slash Windows paths, don't use `/tmp`).
- `~/.pi/agent/extensions/outcomes/` — intra-session writer↔grader loop (for when both roles should run in one session).
