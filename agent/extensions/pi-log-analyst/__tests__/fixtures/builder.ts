// Test fixture builder — small synthetic .jsonl session files.

import * as fsp from "node:fs/promises";
import * as path from "node:path";
import * as os from "node:os";

let counter = 0;
export function id(prefix = "e"): string {
  counter += 1;
  return `${prefix}_${counter.toString(36)}`;
}

export function timestamp(secOffset = 0): string {
  return new Date(Date.UTC(2026, 0, 1, 0, 0, secOffset)).toISOString();
}

export interface FixtureBuilder {
  lines: any[];
  lastId: string | null;
  add(entry: any): FixtureBuilder;
  user(text: string): FixtureBuilder;
  assistant(opts: {
    text?: string;
    thinking?: string;
    toolCalls?: Array<{ name: string; arguments?: any; toolCallId?: string }>;
    stopReason?: string;
    model?: string;
    provider?: string;
    usage?: any;
    errorMessage?: string;
  }): FixtureBuilder;
  toolResult(opts: { toolName: string; toolCallId: string; content?: string; isError?: boolean; details?: any }): FixtureBuilder;
  thinkingLevel(level: string): FixtureBuilder;
  modelChange(modelId: string, provider?: string): FixtureBuilder;
  compaction(opts?: { firstKeptEntryId?: string; summary?: string }): FixtureBuilder;
  customConcernState(concern: string, phase: string): FixtureBuilder;
  customMessage(): FixtureBuilder; // injected steer-like entry
  build(): string;
}

export function newSession(opts: { sessionId?: string; cwd?: string; version?: number } = {}): FixtureBuilder {
  const sessionId = opts.sessionId ?? `session_${id("s")}`;
  const lines: any[] = [
    {
      type: "session",
      id: sessionId,
      cwd: opts.cwd ?? "/tmp/proj",
      timestamp: timestamp(0),
      version: opts.version ?? 3,
    },
  ];
  let lastId: string | null = null;

  function attach(entry: any): any {
    if (!entry.id) entry.id = id(entry.type[0]);
    if (!entry.timestamp) entry.timestamp = timestamp(lines.length);
    if (entry.parentId === undefined) entry.parentId = lastId;
    lines.push(entry);
    lastId = entry.id;
    return entry;
  }

  const b: FixtureBuilder = {
    lines,
    get lastId() { return lastId; },
    add(entry: any) {
      attach(entry);
      return b;
    },
    user(text: string) {
      attach({ type: "message", message: { role: "user", content: text } });
      return b;
    },
    assistant({ text, thinking, toolCalls, stopReason = "end_turn", model = "claude-sonnet-4.6", provider = "anthropic", usage, errorMessage }) {
      const content: any[] = [];
      if (thinking) content.push({ type: "thinking", thinking, thinkingSignature: "sig_" + id("g") });
      if (text) content.push({ type: "text", text });
      if (toolCalls) {
        for (const tc of toolCalls) {
          content.push({
            type: "toolCall",
            toolCallId: tc.toolCallId ?? id("tc"),
            name: tc.name,
            arguments: tc.arguments ?? {},
          });
        }
      }
      attach({
        type: "message",
        message: {
          role: "assistant",
          content,
          stopReason,
          model,
          provider,
          usage: usage ?? { input: 1000, output: 100, costUsd: 0.001 },
          errorMessage,
        },
      });
      return b;
    },
    toolResult({ toolName, toolCallId, content = "ok", isError = false, details = {} }) {
      attach({
        type: "message",
        message: {
          role: "toolResult",
          toolName,
          toolCallId,
          content,
          isError,
          details,
        },
      });
      return b;
    },
    thinkingLevel(level: string) {
      attach({ type: "thinking_level_change", thinkingLevel: level });
      return b;
    },
    modelChange(modelId: string, provider = "anthropic") {
      attach({ type: "model_change", provider, modelId });
      return b;
    },
    compaction(opts2 = {}) {
      attach({ type: "compaction", summary: opts2.summary ?? "compacted", firstKeptEntryId: opts2.firstKeptEntryId });
      return b;
    },
    customConcernState(concern: string, phase: string) {
      attach({
        type: "custom",
        customType: "concern-state",
        data: { concern, phase, since: timestamp(lines.length) },
      });
      return b;
    },
    customMessage() {
      attach({ type: "custom_message", customType: "steer", content: "injected" });
      return b;
    },
    build(): string {
      return lines.map((l) => JSON.stringify(l)).join("\n") + "\n";
    },
  };
  return b;
}

export async function writeFixture(name: string, content: string): Promise<string> {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), `pla-fixture-${name}-`));
  const f = path.join(dir, `${name}.jsonl`);
  await fsp.writeFile(f, content, "utf8");
  return f;
}
