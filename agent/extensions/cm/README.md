/cm Extension — ~/.pi/agent/extensions/cm/index.ts

 ### What it does

 /cm opens a two-step interactive TUI picker:

 1. Client picker — lists all directories under C:\Users\DavidSant\effi-work\clients\ (38 clients)
 2. Matter picker — lists all directories under clients\<selected client>\projects\

 Both steps use a FilteredPicker component: type to filter as-you-go, navigate with ↑↓, confirm with Enter or Tab, cancel with Esc. If a client has only one matter it's auto-selected.

 ### Session state

 ┌───────────────────────────────────┬─────────────────────────────────────────────────────────────────────────────────────────────────────────┐
 │ Mechanism                         │ What it stores                                                                                          │
 ├───────────────────────────────────┼─────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ pi.appendEntry("cm-context", ...) │ Persists { clientId, matterName, matterPath } in the session file — survives /reload and session resume │
 ├───────────────────────────────────┼─────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ before_agent_start                │ Appends a ## Current Client & Matter Context block to the system prompt every turn                      │
 ├───────────────────────────────────┼─────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ ctx.ui.setStatus("cm", ...)       │ Shows ⚖ ClientName / MatterName in the pi footer                                                        │
 ├───────────────────────────────────┼─────────────────────────────────────────────────────────────────────────────────────────────────────────┤
 │ pi.setSessionName(...)            │ Sets the session name to ClientName / MatterName in the session selector                                │
 └───────────────────────────────────┴─────────────────────────────────────────────────────────────────────────────────────────────────────────┘

 ### What the agent sees

 Each turn, the system prompt gains:

 ```
   ## Current Client & Matter Context
   - **client_id**: `ANB Sensors Limited`
   - **matter_name**: `Distribution Template Agreements`
   - **matter_path**: `C:\Users\DavidSant\effi-work\clients\ANB Sensors Limited\projects\Distribution Template Agreements`
 ```

 This makes the exact folder names available to any tool (e.g. an email filing tool) without the agent having to guess.

 ### To activate

 In pi, type /reload (or restart pi) — it will auto-discover the extension at ~/.pi/agent/extensions/cm/index.ts.