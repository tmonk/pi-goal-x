/** Focus a session owns, kept so a rebuilt branch does not cost the session its goal. */
import * as fs from "node:fs";
import * as path from "node:path";
import { normalizeGoalFocusEntry, nowIso, type GoalFocusEntry } from "../goal-record.ts";
import { writeFileAtomicSync } from "./atomic-rename.ts";
import { ensureGoalStorageDirectory, goalStoragePath, isExternalGoalStorage, type GoalStorageContext } from "./goal-root.ts";
import { safeLockName } from "./goal-lock.ts";

export const FOCUS_DIR = ".pi/goals/.focus";

export interface SessionFocusRecord {
	version: 1;
	sessionId: string;
	storageRoot: string;
	focusedGoalId: string | null;
	reason: string;
	at: string;
}

function focusDirectory(ctx: GoalStorageContext): string {
	const dir = goalStoragePath(ctx, FOCUS_DIR);
	if (isExternalGoalStorage(ctx)) ensureGoalStorageDirectory(ctx, FOCUS_DIR, false);
	else fs.mkdirSync(dir, { recursive: true });
	return dir;
}

function sessionFocusPath(ctx: GoalStorageContext, sessionId: string): string {
	return path.join(goalStoragePath(ctx, FOCUS_DIR), `${safeLockName(sessionId)}.json`);
}

export function writeSessionFocus(ctx: GoalStorageContext, sessionId: string, storageRoot: string, entry: GoalFocusEntry): void {
	try {
		const record: SessionFocusRecord = {
			version: 1,
			sessionId,
			storageRoot,
			focusedGoalId: entry.focusedGoalId,
			reason: entry.reason,
			at: nowIso(),
		};
		writeFileAtomicSync(path.join(focusDirectory(ctx), `${safeLockName(sessionId)}.json`), `${JSON.stringify(record, null, "\t")}\n`, { mode: 0o600 });
	} catch {
		// Focus keeps working from the transcript if the mirror cannot be written.
	}
}

export function readSessionFocus(ctx: GoalStorageContext, sessionId: string, storageRoot: string): GoalFocusEntry | null {
	let raw: unknown;
	try {
		raw = JSON.parse(fs.readFileSync(sessionFocusPath(ctx, sessionId), "utf8"));
	} catch {
		return null;
	}
	const record = raw as Partial<SessionFocusRecord> | null;
	if (!record || record.version !== 1 || record.sessionId !== sessionId || record.storageRoot !== storageRoot) return null;
	return normalizeGoalFocusEntry({ version: 1, focusedGoalId: record.focusedGoalId, reason: record.reason });
}

export function clearSessionFocus(ctx: GoalStorageContext, sessionId: string): void {
	try {
		fs.unlinkSync(sessionFocusPath(ctx, sessionId));
	} catch {
	}
}

export function listSessionFocus(ctx: GoalStorageContext): SessionFocusRecord[] {
	try {
		const dir = goalStoragePath(ctx, FOCUS_DIR);
		return fs.readdirSync(dir)
			.filter(name => name.endsWith(".json"))
			.map(name => {
				try {
					return JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as SessionFocusRecord;
				} catch {
					return null;
				}
			})
			.filter((record): record is SessionFocusRecord => !!record && record.version === 1 && typeof record.sessionId === "string");
	} catch {
		return [];
	}
}
