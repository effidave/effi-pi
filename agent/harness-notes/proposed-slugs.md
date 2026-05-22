## 2026-05-19 -- Proposed: auth-credentials

Signals: ERR_STOP_REASON_ERROR with messages `No API key for provider: github-copilot` and `401 IDE token expired: unauthorized: token expired` (sessions 2026-05-18T13-21, 2026-05-18T19-04, 2026-05-19T06-57, plus 2 others).

Rationale: token/credential expiry is a recurring class of stop-reason errors that doesn't fit cleanly under tool-error-patterns (it isn't a tool-input mistake) or state-persistence (the harness *does* persist the token; it's the external provider that revokes it). It deserves its own area because the fix is harness-side (auto-refresh? friendlier surfacing?) rather than skill-side guidance.

Proposed slug: `auth-credentials`

---

## External fixes suggested (not area slugs -- harness code issues identified during consolidation)

### 2026-05-19 -- wp_send isError on silent_loop success

**Extension**: file-watching skill / effi_watch wp_send long-poll handler
**Symptom**: `wp_send` sets `isError=true` when the poll times out (after 600s), even when the JSON body reports `{ "success": true, "found": false, "continue": true }` (a normal "no instruction yet" response). This causes pi-log-analyst to count it as ERR_TOOL_FAILURE and triggers LOOP_TOOL_REPEAT in the agent.
**Fix**: the skill should check the JSON body's `success` field before setting `isError`. A `found:false` + `continue:true` response is not an error -- it is a normal silent loop cycle.
**Estimated impact**: would remove ~1-3 false ERR_TOOL_FAILURE signals per watcher session. Medium priority.
