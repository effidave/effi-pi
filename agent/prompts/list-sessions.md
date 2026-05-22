---
description: List all current pi sessions (newest first)
---
List all current pi sessions stored under `C:\Users\DavidSant\.pi\agent\sessions\`. Use bash to:

1. Find all `.jsonl` files recursively under that directory.
2. For each file, extract the first `{"type":"session",...}` line to get the session `id`, `timestamp`, and `cwd`, and the first `{"type":"user",...}` message to get a preview of the opening prompt.
3. Display the results as a table sorted newest-first with columns: **Timestamp**, **CWD**, **First message preview** (truncated to ~60 chars), and **Session ID**.

Keep the output concise. If there are more than 20 sessions, show the 20 most recent and note how many were omitted.
