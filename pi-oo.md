 Here's the OO structure of a pi harness session, working roughly outside-in.

 Layered model

 ```
   AgentSessionRuntime          ← top-level orchestrator (one per pi window)
   └── AgentSession             ← active conversation + extensions + tools
       ├── Agent                ← LLM driver (from @earendil-works/pi-agent)
       ├── SessionManager       ← persistent JSONL tree of entries
       ├── SettingsManager      ← user/project/session settings cascade
       ├── ModelRegistry        ← available providers/models
       ├── ResourceLoader       ← skills, prompt templates, etc.
       ├── EventBus             ← pub/sub channel for extensions
       └── ExtensionBindings    ← loaded extension instances
 ```

 Source (in node_modules/@earendil-works/pi-coding-agent/dist/core/):
 - agent-session-runtime.d.ts — AgentSessionRuntime
 - agent-session.d.ts — AgentSession
 - session-manager.d.ts — SessionManager + all entry/message types
 - messages.d.ts — extended message types
 - event-bus.d.ts — EventBus interface

 SessionManager — the persisted tree

 A session is a tree of entries stored as JSONL. Every entry shares:

 ```ts
   interface SessionEntryBase {
     type: string;
     id: string;              // 8-char hex
     parentId: string | null; // null only for the root
     timestamp: string;       // ISO
   }
 ```

 The first line is a SessionHeader (type:"session", version:3, cwd, optional parentSession). It is metadata, not part of the tree.

 Subsequent lines are SessionEntry, a discriminated union of:

 ┌───────────────────────┬──────────────────────────┬─────────────────────────────────────────────────────────┐
 │ type                  │ Entry interface          │ Purpose                                                 │
 ├───────────────────────┼──────────────────────────┼─────────────────────────────────────────────────────────┤
 │ message               │ SessionMessageEntry      │ wraps an AgentMessage (the real conversational content) │
 ├───────────────────────┼──────────────────────────┼─────────────────────────────────────────────────────────┤
 │ model_change          │ ModelChangeEntry         │ user swapped model                                      │
 ├───────────────────────┼──────────────────────────┼─────────────────────────────────────────────────────────┤
 │ thinking_level_change │ ThinkingLevelChangeEntry │ user changed reasoning level                            │
 ├───────────────────────┼──────────────────────────┼─────────────────────────────────────────────────────────┤
 │ compaction            │ CompactionEntry<T>       │ summary that replaces older context                     │
 ├───────────────────────┼──────────────────────────┼─────────────────────────────────────────────────────────┤
 │ branch_summary        │ BranchSummaryEntry<T>    │ summary of an abandoned /tree branch                    │
 ├───────────────────────┼──────────────────────────┼─────────────────────────────────────────────────────────┤
 │ custom                │ CustomEntry<T>           │ extension state, not sent to LLM                        │
 ├───────────────────────┼──────────────────────────┼─────────────────────────────────────────────────────────┤
 │ custom_message        │ CustomMessageEntry<T>    │ extension-injected message, is sent to LLM              │
 ├───────────────────────┼──────────────────────────┼─────────────────────────────────────────────────────────┤
 │ label                 │ LabelEntry               │ user bookmark pointing at targetId                      │
 ├───────────────────────┼──────────────────────────┼─────────────────────────────────────────────────────────┤
 │ session_info          │ SessionInfoEntry         │ e.g. /name                                              │
 └───────────────────────┴──────────────────────────┴─────────────────────────────────────────────────────────┘

 The tree is navigated by walking parent pointers. The "active leaf" is the current tip; /tree moves the leaf and /fork / /clone materialise a branch to a new file. SessionTreeNode is the in-memory view
 (getTree()); getBranch() returns the linear path from root to leaf, which is what gets fed to the LLM.

 ReadonlySessionManager is the safe subset of SessionManager extensions are handed (getLeafEntry, getEntry, getBranch, getEntries, getTree, getLabel, etc.).

 AgentMessage — what lives inside SessionMessageEntry.message

 A discriminated union by role:

 From @earendil-works/pi-ai (types.ts):
 - UserMessage — role:"user", content is string or array of TextContent | ImageContent.
 - AssistantMessage — role:"assistant", content is array of TextContent | ThinkingContent | ToolCall, plus provider, model, usage (input/output/cache tokens + cost), stopReason
   (stop|length|toolUse|error|aborted).
 - ToolResultMessage — role:"toolResult", toolCallId, toolName, content array, isError, optional details.

 Extended by pi-coding-agent (messages.ts):
 - BashExecutionMessage — role:"bashExecution", captured command/output/exitCode, truncated, excludeFromContext (the !! prefix).
 - CustomMessage<T> — role:"custom", with customType identifying the extension, display flag for the TUI.
 - BranchSummaryMessage, CompactionSummaryMessage — in-context summaries.

 Content blocks carried inside messages:
 - TextContent { type:"text", text }
 - ImageContent { type:"image", data, mimeType }
 - ThinkingContent { type:"thinking", thinking }
 - ToolCall { type:"toolCall", id, name, arguments }

 AgentSession — runtime over the SessionManager

 AgentSession (in agent-session.ts) owns the live state for one conversation:

 - agent, sessionManager, settingsManager, cwd
 - model: Model<any>, thinkingLevel, modelRegistry, resourceLoader
 - extensions: ExtensionBindings
 - methods: subscribe(listener), dispose(), getActiveToolNames(), getAllTools(), getToolDefinition(), setActiveToolsByName(), setScopedModels(), plus prompting via PromptOptions, model cycling, stats.

 Events flow through AgentSessionEvent = AgentEvent | <pi-specific events>. The pi-specific ones include queue_update, compaction_start/compaction_end, session_info_changed, thinking_level_changed,
 auto_retry_start/auto_retry_end. Listeners attach via subscribe().

 A separate EventBus (emit(channel, data) / on(channel, handler)) is the pub/sub bus extensions use to talk to each other, distinct from the AgentSession's typed lifecycle event stream.

 AgentSessionRuntime — top wrapper

 AgentSessionRuntime (in agent-session-runtime.ts) constructs an AgentSession plus the surrounding plumbing (auth storage, package manager, telemetry, footer data provider, keybindings, skills, slash
 commands). The TUI/CLI talks to the runtime; the runtime exposes the session.

 Quick mental model

 - Runtime = a pi process/window.
 - AgentSession = the live conversation object (model + tools + extensions + listeners).
 - SessionManager = the on-disk tree of immutable entries.
 - SessionEntry = a node in that tree (mostly messages, plus model/thinking changes, compactions, branch summaries, labels, custom extension data).
 - AgentMessage = the actual conversational payload inside a SessionMessageEntry, a role-tagged union with typed content blocks.
 - Events come in two flavours: AgentSessionEvent (typed lifecycle stream via subscribe) and EventBus (untyped pub/sub for extension-to-extension messaging).