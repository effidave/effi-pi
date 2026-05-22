/**
 * Client/Matter Context Extension (/cm)
 *
 * Registers the /cm command which opens a two-step TUI picker:
 *   1. Pick a client from C:\Users\DavidSant\effi-work\clients\
 *   2. Pick a matter from clients\<Client>\projects\
 *
 * The selected client and matter are stored as session data so the agent and
 * other tools (e.g. email filing) can access them.
 *
 * Usage:  /cm          — open the picker
 *         /cm <args>   — same (args ignored; always shows picker)
 *
 * Session state exposed via:
 *   - before_agent_start injection (client_id, matter_name, matter_path)
 *   - setStatus footer indicator
 *   - appendEntry for persistence across /reload
 */

import { readdirSync, existsSync } from "node:fs";
import { join } from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { DynamicBorder } from "@earendil-works/pi-coding-agent";
import { Container, Input, Key, matchesKey, type SelectItem, SelectList, Text } from "@earendil-works/pi-tui";

// ─── Constants ────────────────────────────────────────────────────────────────

const CLIENTS_ROOT = "C:\\Users\\DavidSant\\effi-work\\clients";
const STATE_ENTRY_TYPE = "cm-context";

// ─── State shape ─────────────────────────────────────────────────────────────

interface CmState {
  clientId: string;       // exact folder name, e.g. "ANB Sensors Limited"
  matterName: string;     // exact matter folder, e.g. "Distribution Template Agreements"
  matterPath: string;     // full path to the matter folder
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

/** List immediate sub-directories of a path, sorted alphabetically. */
function listDirs(dirPath: string): string[] {
  try {
    return readdirSync(dirPath, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => d.name)
      .sort();
  } catch {
    return [];
  }
}

/** List clients (exclude files like INDEX.md, AGENTS.md) */
function listClients(): string[] {
  return listDirs(CLIENTS_ROOT).filter(
    (name) => !name.endsWith(".md") && name !== "INDEX.md" && name !== "AGENTS.md"
  );
}

/** List matters for a given client folder name */
function listMatters(clientId: string): string[] {
  const projectsPath = join(CLIENTS_ROOT, clientId, "projects");
  if (!existsSync(projectsPath)) return [];
  return listDirs(projectsPath);
}

// ─── Filtered Picker component ───────────────────────────────────────────────
//
// A compound component that combines an Input (filter field) with a SelectList.
// The Input always has logical focus for character input; arrow keys / enter /
// escape are forwarded to the SelectList.

interface FilteredPickerOptions {
  title: string;
  items: SelectItem[];
  placeholder?: string;
  onSelect: (item: SelectItem) => void;
  onCancel: () => void;
  tui: { requestRender(): void };
  theme: {
    fg(color: string, text: string): string;
    bold(text: string): string;
  };
}

class FilteredPicker {
  private container: Container;
  private input: Input;
  private selectList: SelectList;
  private tui: { requestRender(): void };
  private theme: { fg(color: string, text: string): string; bold(text: string): string };

  // Focusable propagation
  focused = false;

  constructor(opts: FilteredPickerOptions) {
    this.tui = opts.tui;
    this.theme = opts.theme;

    const selectItems = opts.items;
    const maxVisible = Math.min(selectItems.length, 12);

    // Build SelectList
    this.selectList = new SelectList(
      selectItems,
      maxVisible,
      {
        selectedPrefix: (t) => opts.theme.fg("accent", t),
        selectedText: (t) => opts.theme.fg("accent", t),
        description: (t) => opts.theme.fg("muted", t),
        scrollInfo: (t) => opts.theme.fg("dim", t),
        noMatch: (t) => opts.theme.fg("warning", t),
      }
    );
    this.selectList.onSelect = opts.onSelect;
    this.selectList.onCancel = opts.onCancel;

    // Build Input for filtering
    this.input = new Input();
    this.input.onEscape = opts.onCancel;
    this.input.onSubmit = () => {
      // Enter on the input confirms the highlighted item
      const item = this.selectList.getSelectedItem();
      if (item) opts.onSelect(item);
    };

    // Build container
    this.container = new Container();
    this.container.addChild(new DynamicBorder((s: string) => opts.theme.fg("accent", s)));
    this.container.addChild(
      new Text(opts.theme.fg("accent", opts.theme.bold(opts.title)), 1, 0)
    );
    // Filter label + input row rendered via a wrapper Text that we update
    this.container.addChild(new Text(opts.theme.fg("dim", `  Filter: `), 0, 0));
    this.container.addChild(this.input);
    this.container.addChild(new Text("", 0, 0)); // spacer line
    this.container.addChild(this.selectList);
    this.container.addChild(
      new Text(opts.theme.fg("dim", "  type to filter  ↑↓ navigate  enter select  esc cancel"), 0, 0)
    );
    this.container.addChild(new DynamicBorder((s: string) => opts.theme.fg("accent", s)));
  }

  render(width: number): string[] {
    return this.container.render(width);
  }

  invalidate(): void {
    this.container.invalidate();
  }

  handleInput(data: string): void {
    // Arrow keys and Tab → navigate list
    if (
      matchesKey(data, Key.up) ||
      matchesKey(data, Key.down) ||
      matchesKey(data, Key.tab)
    ) {
      this.selectList.handleInput(data);
      this.tui.requestRender();
      return;
    }

    // Enter → confirm current selection
    if (matchesKey(data, Key.enter)) {
      const item = this.selectList.getSelectedItem();
      if (item) {
        this.selectList.onSelect?.(item);
      }
      return;
    }

    // Escape → cancel
    if (matchesKey(data, Key.escape)) {
      this.selectList.onCancel?.();
      return;
    }

    // All other input → update the filter field
    this.input.handleInput(data);
    this.selectList.setFilter(this.input.getValue());
    this.tui.requestRender();
  }
}

// ─── Extension ───────────────────────────────────────────────────────────────

export default function cmExtension(pi: ExtensionAPI) {
  let state: CmState | undefined;

  // ── Status bar ──────────────────────────────────────────────────────────

  function updateStatus(ctx: ExtensionContext) {
    if (state) {
      const label = `${state.clientId} / ${state.matterName}`;
      ctx.ui.setStatus("cm", ctx.ui.theme.fg("accent", `${label}`)); // ...show the client/matter in the status bar
    } else {
      ctx.ui.setStatus("cm", undefined);
    }
  }


  // ── Persist & restore ────────────────────────────────────────────────────

  function persistState() {
    if (state) {
      pi.appendEntry(STATE_ENTRY_TYPE, state);
    }
  }

  function restoreState(ctx: ExtensionContext) {
    const entries = ctx.sessionManager.getBranch();
    for (const entry of entries) {
      if (entry.type === "custom" && entry.customType === STATE_ENTRY_TYPE) {
        const data = entry.data as CmState | undefined;
        if (data?.clientId && data?.matterName && data?.matterPath) {
          state = data;
        }
      }
    }
  }

  // ── TUI picker helpers ────────────────────────────────────────────────────

  /** Show the filtered picker for a list of string options. */
  async function showPicker(
    ctx: ExtensionContext,
    title: string,
    options: string[]
  ): Promise<string | null> {
    if (options.length === 0) return null;

    const items: SelectItem[] = options.map((name) => ({ value: name, label: name }));

    return ctx.ui.custom<string | null>((tui, theme, _kb, done) => {
      const picker = new FilteredPicker({
        title,
        items,
        tui,
        theme,
        onSelect: (item) => done(item.value),
        onCancel: () => done(null),
      });

      return {
        render: (w) => picker.render(w),
        invalidate: () => picker.invalidate(),
        handleInput: (data) => picker.handleInput(data),
      };
    });
  }

  // ── /cm command ───────────────────────────────────────────────────────────

  pi.registerCommand("cm", {
    description: "Set client and matter context for this session",
    handler: async (_args, ctx) => {
      // Step 1: pick client
      const clients = listClients();
      if (clients.length === 0) {
        ctx.ui.notify(`No clients found in ${CLIENTS_ROOT}`, "error");
        return;
      }

      const clientId = await showPicker(ctx, "Select Client", clients);
      if (!clientId) return; // user cancelled

      // Step 2: pick matter
      const matters = listMatters(clientId);
      if (matters.length === 0) {
        ctx.ui.notify(`No matters found for client "${clientId}"`, "warning");
        return;
      }

      let matterName: string | null;

      if (matters.length === 1) {
        // Auto-select single matter
        matterName = matters[0]!;
        ctx.ui.notify(`Auto-selected matter: ${matterName}`, "info");
      } else {
        matterName = await showPicker(ctx, `Select Matter  (${clientId})`, matters);
      }

      if (!matterName) return; // user cancelled

      // Commit the selection
      state = {
        clientId,
        matterName,
        matterPath: join(CLIENTS_ROOT, clientId, "projects", matterName),
      };

      persistState();
      pi.setSessionName(`${clientId}`);

      updateStatus(ctx);

      ctx.ui.notify(
        `Context set: ${clientId} / ${matterName}`,
        "info"
      );
    },
  });


  // ── Inject context into agent system prompt ───────────────────────────────

  pi.on("before_agent_start", async (event) => {
    if (!state) return;

    // Skip injection if the system prompt (e.g. from AGENTS.md) already
    // contains the current client_id and matter_path values — no duplication.
    const alreadyPresent =
      event.systemPrompt.includes(`\`${state.clientId}\``) &&
      event.systemPrompt.includes(`\`${state.matterPath}\``);

    if (alreadyPresent) return;

    const injection = [
      "",
      "## Current Client & Matter Context",
      `- **client_id**: \`${state.clientId}\``,
      `- **matter_name**: \`${state.matterName}\``,
      `- **matter_path**: \`${state.matterPath}\``,
      "",
      "Use these values when filing documents, emails, or performing any client-specific actions.",
    ].join("\n");

    return {
      systemPrompt: event.systemPrompt + injection,
    };
  });

  // ── Session lifecycle ─────────────────────────────────────────────────────

  pi.on("session_start", async (_event, ctx) => {
    state = undefined;
    restoreState(ctx);
    updateStatus(ctx);
  });
}
