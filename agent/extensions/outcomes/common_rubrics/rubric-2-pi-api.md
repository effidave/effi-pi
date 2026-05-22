# Pi API Compliance Rubric

This is the rubric for grading the artifact(s).

The pi docs and API reference materials are at `C:\Users\DavidSant\npm-global\node_modules\@earendil-works\pi-coding-agent\docs`.  You should take these into account as part of your grading of the artifact(s).

## Use of Pi Primitives

- No behaviour is reimplemented that pi already provides via `pi.on`, `pi.events`, `pi.registerTool`, `pi.registerCommand`, `pi.registerShortcut`, `pi.appendEntry`, `ctx.ui`, `pi.exec`, or the session control methods
- User interaction uses `ctx.ui` methods — `ctx.ui.notify`, `ctx.ui.confirm`, `ctx.ui.select`, `ctx.ui.input` — rather than writing directly to stdout or stderr
- Inter-extension communication uses `pi.events` rather than a custom event system or shared module state
- New tools, commands, and shared bus events are exposed where doing so would allow downstream extensions to compose with this one

## Event Handlers

- Every `tool_call` and `tool_result` handler uses `isToolCallEventType` or `isBashToolResult` narrowing before accessing tool-specific properties
- `tool_call` handlers that block return `{ block: true, reason }` and nothing else
- `tool_result` handlers that modify results return only the fields they are changing
- `context` event handlers return `{ messages }` with a modified copy — they do not mutate the messages array in place

## Async Safety

- Async work inside tool `execute` functions and event handlers passes `ctx.signal` to any `fetch`, `pi.exec`, or other abort-aware call
- No fire-and-forget async calls inside event handlers that could outlive the handler's scope

## State Management

- Extension state that must survive session branching is stored in tool result `details` and reconstructed from `ctx.sessionManager.getBranch()` in a `session_start` handler — not held only in closure variables
- Stateful resources (connections, timers, file handles) are released in a `session_shutdown` handler

## Custom Tools

- Every `execute` function returns `{ content: [{ type: "text", text }], details? }`
- Errors are thrown, not returned as `{ isError: true }`
- Every tool has a `promptSnippet` so it appears in the system prompt's Available tools section
- Every `promptGuidelines` entry names the tool explicitly (e.g. "Use my_tool when...") rather than using "this tool" or "the tool"
- Tools that read then write a file wrap the operation in `withFileMutationQueue`
- Tools whose output may be large apply `truncateHead` or `truncateTail` and tell the agent where the full output was saved
