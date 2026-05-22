// logs.ts – per-day log file management for billing-footer extension
//
// Writes one JSON file per calendar day to:
//   ~/.pi/agent/extensions/billing-footer/logs/YYYY-MM-DD.json
//
// Rolling window: keeps the 7 most recent files, deletes older ones on each write.
// Same-day fetches overwrite the existing file (freshest data wins).

import * as fs from "node:fs/promises";
import * as os from "node:os";
import * as path from "node:path";

import type { BillingData, BillingResponse } from "./billing.js";

export interface LogEntry {
	date: string; // YYYY-MM-DD
	fetchedAt: string; // ISO 8601
	monthly: BillingResponse;
	daily: BillingResponse;
}

const MAX_LOGS = 7;

export function getLogsDir(): string {
	return path.join(os.homedir(), ".pi", "agent", "extensions", "billing-footer", "logs");
}

function toDateStr(year: number, month: number, day: number): string {
	return [year, String(month).padStart(2, "0"), String(day).padStart(2, "0")].join("-");
}

export async function writeLog(data: BillingData): Promise<void> {
	const dir = getLogsDir();
	await fs.mkdir(dir, { recursive: true });

	const entry: LogEntry = {
		date: toDateStr(data.year, data.month, data.day),
		fetchedAt: new Date(data.fetchedAt).toISOString(),
		monthly: data.monthly,
		daily: data.daily,
	};

	// Overwrite today's file with the freshest data
	const filePath = path.join(dir, `${entry.date}.json`);
	await fs.writeFile(filePath, JSON.stringify(entry, null, 2), "utf-8");

	// Rotate: keep only the MAX_LOGS most recent files.
	// ISO date filenames sort lexicographically = chronologically.
	const all = (await fs.readdir(dir))
		.filter((f) => /^\d{4}-\d{2}-\d{2}\.json$/.test(f))
		.sort();

	const toDelete = all.slice(0, Math.max(0, all.length - MAX_LOGS));
	await Promise.all(toDelete.map((f) => fs.unlink(path.join(dir, f))));
}
