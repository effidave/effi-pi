/**
 * export-to-dir.ts
 *
 * Shadows the built-in /export command so sessions always land in
 * ~/.pi-sessions/ instead of the current working directory.
 *
 * Also registers Ctrl+Shift+E as a shortcut for the same action.
 *
 * Install: place in ~/.pi/agent/extensions/ and run /reload inside pi.
 */

import type { ExtensionAPI, ExtensionCommandContext, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { mkdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import { createRequire } from "node:module";
import { pathToFileURL } from "node:url";

// ── Config ─────────────────────────────────────────────────────────────────

const EXPORT_DIR = join(homedir(), ".pi-sessions");

// ── Export function loader ─────────────────────────────────────────────────
//
// exportFromFile() lives inside the pi package but is not in its public
// exports map.  We resolve the package's main entry to find the package root,
// then dynamic-import the internal module by absolute file URL — absolute-path
// imports bypass the exports map restriction.
//
// __filename is injected by jiti (the TypeScript loader pi uses for extensions).

type ExportFn = (
  inputPath: string,
  options?: { outputPath?: string; themeName?: string }
) => Promise<string>;

let _exportFn: ExportFn | null = null;

async function getExportFn(): Promise<ExportFn> {
  if (_exportFn) return _exportFn;

  const req = createRequire(__filename);
  const entry = req.resolve("@earendil-works/pi-coding-agent");
  const pkgRoot = entry.replace(/[/\\]dist[/\\]index\.js$/, "");
  const modUrl = pathToFileURL(
    join(pkgRoot, "dist", "core", "export-html", "index.js")
  ).href;

  const mod = await import(modUrl);
  _exportFn = mod.exportFromFile as ExportFn;
  return _exportFn;
}

// ── Core export logic ──────────────────────────────────────────────────────

async function doExport(
  ctx: ExtensionCommandContext | ExtensionContext
): Promise<void> {
  const sessionFile = ctx.sessionManager.getSessionFile();
  if (!sessionFile) {
    ctx.ui.notify("Cannot export: session has no file (in-memory session)", "error");
    return;
  }

  mkdirSync(EXPORT_DIR, { recursive: true });

  const outPath = join(
    EXPORT_DIR,
    `pi-session-${basename(sessionFile, ".jsonl")}.html`
  );

  try {
    const fn = await getExportFn();
    await fn(sessionFile, { outputPath: outPath });
    ctx.ui.notify(`Exported → ${outPath}`, "info");
  } catch (err) {
    ctx.ui.notify(
      `Export failed: ${err instanceof Error ? err.message : String(err)}`,
      "error"
    );
  }
}

// ── Extension entry point ──────────────────────────────────────────────────

export default function (pi: ExtensionAPI) {
  // Shadow the built-in /export command.
  // Extension commands are checked before built-ins, so this wins.
  pi.registerCommand("export", {
    description: `Export session HTML to ${EXPORT_DIR}`,
    handler: async (_args, ctx) => {
      await ctx.waitForIdle();
      await doExport(ctx);
    },
  });

  // Keyboard shortcut for the same action.
  pi.registerShortcut("ctrl+shift+e", {
    description: `Export session HTML to ${EXPORT_DIR}`,
    handler: async (ctx) => {
      if (!ctx.isIdle()) {
        ctx.ui.notify("Cannot export while the agent is running — press Esc first", "error");
        return;
      }
      await doExport(ctx);
    },
  });
}
