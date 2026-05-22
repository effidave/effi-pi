// Type definitions for the pi-log-analyst MVP (Phase 1).
// Mirrors the §4 / §7.5 types in pi-log-analyst-spec.md, scoped to Phase 1.

export type Severity = "info" | "low" | "medium" | "high" | "critical";

export type AutonomyGrade = "thin" | "encouraging" | "controlling";

// Closed vocabulary, identical to pi-log-analyst-spec §A.1 / §5.2.4 PrincipleCodeSchema.
export type PrincipleCode =
  | "ACP-1a" | "ACP-1b"
  | "AP-2" | "AP-3" | "AP-4"
  | "GAFA-5a-i" | "GAFA-5a-ii" | "GAFA-5a-iii" | "GAFA-5a-iv"
  | "GAFI-6a-i" | "GAFI-6a-ii" | "GAFI-6a-iii" | "GAFI-6a-iv" | "GAFI-6b"
  | "FUP-7" | "FUP-8" | "FUP-9";

// ── Pi session entry shapes (subset we care about for Phase 1) ───────────────

export interface SessionHeader {
  type: "session";
  id: string;             // session UUID; NOT a graph entry id
  cwd?: string;
  timestamp: string;
  parentSession?: string | null;
  version?: number;
  // Display name (separate from `name` on session_info entries).
}

export interface ThinkingBlock {
  type: "thinking";
  thinking: string;
  thinkingSignature?: string;
}
export interface TextBlock {
  type: "text";
  text: string;
}
export interface ToolCallBlock {
  type: "toolCall";
  id?: string;
  toolCallId?: string;
  name: string;
  arguments?: unknown;
  input?: unknown; // some providers use 'input'
}
export type ContentBlock = ThinkingBlock | TextBlock | ToolCallBlock | { type: string; [k: string]: unknown };

export interface UsageInfo {
  input?: number;
  output?: number;
  cacheRead?: number;
  cacheCreated?: number;
  costUsd?: number;
}

export interface AssistantMessage {
  role: "assistant";
  content: ContentBlock[];
  model?: string;
  provider?: string;
  usage?: UsageInfo;
  stopReason?: string;
  errorMessage?: string;
}
export interface UserMessage {
  role: "user";
  content: string | ContentBlock[];
}
export interface ToolResultMessage {
  role: "toolResult";
  toolName: string;
  toolCallId: string;
  content: string | ContentBlock[];
  isError?: boolean;
  details?: { exitCode?: number; [k: string]: unknown };
}
export type Message = AssistantMessage | UserMessage | ToolResultMessage;

export interface MessageEntry {
  type: "message";
  id: string;
  parentId: string | null;
  timestamp: string;
  message: Message;
}

export interface ModelChangeEntry {
  type: "model_change";
  id: string;
  parentId: string | null;
  timestamp: string;
  provider: string;
  modelId: string;
}
export interface ThinkingLevelChangeEntry {
  type: "thinking_level_change";
  id: string;
  parentId: string | null;
  timestamp: string;
  thinkingLevel: "off" | "low" | "medium" | "high" | string;
}
export interface CompactionEntry {
  type: "compaction";
  id: string;
  parentId: string | null;
  timestamp: string;
  summary?: string;
  tokensBefore?: number;
  firstKeptEntryId?: string;
}
export interface BranchSummaryEntry {
  type: "branch_summary";
  id: string;
  parentId: string | null;
  timestamp: string;
  summary?: string;
  fromId?: string;
}
export interface SessionInfoEntry {
  type: "session_info";
  id: string;
  parentId: string | null;
  timestamp: string;
  name?: string;
}
export interface LabelEntry {
  type: "label";
  id: string;
  parentId: string | null;
  timestamp: string;
  targetId?: string;
  label?: string;
}
export interface CustomEntry {
  type: "custom";
  id: string;
  parentId: string | null;
  timestamp: string;
  customType: string;
  data?: unknown;
}
export interface CustomMessageEntry {
  type: "custom_message";
  id: string;
  parentId: string | null;
  timestamp: string;
  customType: string;
  content?: unknown;
  display?: boolean;
}

export type ParsedEntry =
  | MessageEntry
  | ModelChangeEntry
  | ThinkingLevelChangeEntry
  | CompactionEntry
  | BranchSummaryEntry
  | SessionInfoEntry
  | LabelEntry
  | CustomEntry
  | CustomMessageEntry;

// Conversation entries (used for leaf-candidate set per §4.1).
export const CONVERSATION_TYPES = new Set([
  "message",
  "compaction",
  "branch_summary",
  "model_change",
  "thinking_level_change",
  "label",
  "session_info",
]);

// ── Derived structures ──────────────────────────────────────────────────────

export interface ReasoningTrace {
  entryId: string;
  turnIndex: number;
  model: string;
  provider: string;
  thinkingLevel: string;
  text: string;
  thinkingSignature?: string;
  timestamp: string;
  precedingUserPrompt: string;
  followingToolCalls: Array<{ name: string; arguments: unknown }>;
  stopReason: string;
}

export interface UsageSummary {
  totalInput: number;
  totalOutput: number;
  totalCacheRead: number;
  totalCacheCreated: number;
  estimatedCostUsd: number;
  turnCount: number;
}

export interface ModelChange {
  entryId: string;
  timestamp: string;
  provider: string;
  modelId: string;
}

export interface ErrorEvent {
  entryId: string;
  kind: "tool_error" | "stop_reason_error" | "stop_reason_length";
  detail: string;
  timestamp: string;
}

export interface ParseWarning {
  level: "info" | "warn" | "error";
  message: string;
  line?: number;
  raw?: string;
}

export interface ConcernPhase {
  phase: string;
  since: string;
}

export interface ConcernManifestEntry {
  phase: string;
  since: string;
  escalationHistory: Array<{
    from: string;
    to: string;
    date: string;
    triggerSessionId: string;
  }>;
  signalRecurrenceCounts: Record<string, number>;
  lastReviewedSessionId: string;
}
export type ConcernManifest = Record<string, ConcernManifestEntry>;

export interface SessionContext {
  header: SessionHeader;
  filePath: string;
  entries: ParsedEntry[];
  branch: ParsedEntry[];
  traces: ReasoningTrace[];
  usageSummary: UsageSummary;
  modelHistory: ModelChange[];
  errorEvents: ErrorEvent[];
  toolCallFrequency: Record<string, number>;
  sessionDurationMs: number;
  parseWarnings: ParseWarning[];
  contextWindowTokens?: number;
  lastTurnInputTokens?: number;
  concernPhases: Record<string, ConcernPhase>;
  concernManifest?: ConcernManifest;
  // Map of toolCallId -> { toolName, arguments } built across the active branch (§5.1.6).
  toolCallById: Map<string, { toolName: string; arguments: unknown; assistantEntryId: string }>;
}

// ── Signals and recommendations ─────────────────────────────────────────────

export interface Signal {
  instanceId: string;
  id: string;             // signal type id, e.g. "ERR_TOOL_FAILURE"
  source: "deterministic" | "agent";
  severity: Severity;
  candidate: boolean;
  description: string;
  evidence: string;
  entryIds: string[];
  recommendation: string;
}

export type HarnessElement =
  | "skill" | "extension" | "prompt-template"
  | "system-prompt" | "tool" | "config";

export interface HarnessRecommendation {
  signalId: string;
  concern: string;
  severity: Severity;
  occurrenceCount: number;
  principle: PrincipleCode;
  principleShortDescription: string;
  description: string;
  rationale: string;
  evidence: string;
  harnessElement: HarnessElement;
  suggestedChange: string;
  autonomyGrade: AutonomyGrade;
  notes: string[];
}

export interface AnalysisResult {
  sessionId: string;
  sessionPath: string;
  analysedAt: string;
  mode: "deterministic";
  signals: Signal[];
  recommendations: HarnessRecommendation[];
  parseWarnings: ParseWarning[];
  modelHistory: ModelChange[];
  usageSummary: UsageSummary;
}

// ── Config (Phase 1 subset) ─────────────────────────────────────────────────

export interface AnalystConfig {
  mode: "deterministic"; // Phase 1 only deterministic
  severityThreshold: Severity;
  actions: {
    writeFindings: boolean | { path?: string; format?: "json" | "markdown" | "both" };
    harnessRecommendations: boolean | { path?: string };
  };
  reasoning: {
    extract: boolean;
    maxTraceLength: number;
  };
  deterministic: {
    loopRepeatThreshold: number;
    stallTurnThreshold: number;
    additionalProductiveTools: string[];
    costThreshold: number;
    contextWindowFraction: number;
    contextWindowOverrides: Record<string, number>;
    contextEntriesPerSignal: number;
    disabledSignalIds: string[];
  };
  outputDir: string; // default: ~/.pi/agent/log-analysis
  manifestPath: string; // default: ~/.pi/agent/concerns/manifest.json
}
