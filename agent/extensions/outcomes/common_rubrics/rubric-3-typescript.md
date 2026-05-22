# TypeScript Type Safety Rubric

This is the rubric for grading the artifact(s).

## Tool Parameter Schemas

- Every `registerTool` `parameters` field uses `Type.Object` from `typebox`
- String enum parameters use `StringEnum` from `@earendil-works/pi-ai`, not `Type.Union(Type.Literal(...))`

## Type Safety

- No `as any` or `: any` on `event.input`, `event.details`, `params`, or tool result content where a typed alternative exists
- Every `execute` function's return type is explicitly annotated or inferable without `any`

## Event Handler Return Types

- `tool_call` handlers return `{ block: true, reason?: string } | undefined` — no other shape
- `tool_result` handlers return `{ content?, details?, isError? } | undefined` — no other shape
- `context` handlers return `{ messages: Message[] } | undefined` — no other shape
- `before_agent_start` handlers return `{ message?, systemPrompt? } | undefined` — no other shape

## Tool Result Details

- Every tool that returns a `details` object has a declared TypeScript interface or type alias for its shape
- The `details` type is reused in `renderResult` and in `session_start` reconstruction where applicable
