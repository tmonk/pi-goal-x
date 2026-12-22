/**
 * Persistent pool snapshot (NAF cold start, 2026-08-06).
 *
 * The in-memory pool cache is empty in a fresh process, so a cold pool read
 * used to scan every goal file (2 fs ops per goal). The snapshot keeps the
 * whole pool in ONE file: a cold read is lstat(root) + readFile(snapshot),
 * and every extension write keeps it current (read-modify-write).
 *
 * Freshness: a full scan records the goals-dir mtime. If it differs (or an
 * update left none) and the file names do too, the caller scans again. Editing
 * a goal file in place does not change the dir mtime, so each file's mtime and
 * size are recorded too and checked with one lstat per goal.
 *
 * Every write here is best-effort: a missing or stale snapshot only costs a
 * full scan on the next cold read.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import { writeFileAtomic, writeFileAtomicSync } from "./atomic-rename.ts";
import { ensureGoalStorageDirectory, goalPoolSnapshotPath, isExternalGoalStorage } from "./goal-root.ts";
import { isActiveGoalFileName, type GoalFileContext } from "./goal-paths.ts";
import { normalizeRelPath, type GoalRecord } from "../goal-record.ts";

interface PoolSnapshot {
	version: 1;
	dirMtimeMs: number;
	goals: GoalRecord[];
	/** "mtime:size" of each goal file as it was read or written, by file name. */
	stamps?: Record<string, string>;
}

/** Before 2026-08-09 the snapshot lived inside the goals dir. */
const LEGACY_NAME = ".goals-pool-snapshot.json";

function legacyPath(root: string): string {
	return path.join(root, LEGACY_NAME);
}

/** Validate snapshot text; null when it is missing, corrupt or an unknown version. */
function parseSnapshot(text: string): PoolSnapshot | null {
	try {
		const data = JSON.parse(text) as Partial<PoolSnapshot>;
		if (data.version === 1 && Array.isArray(data.goals) && typeof data.dirMtimeMs === "number") return data as PoolSnapshot;
	} catch {
		// corrupt: the caller falls back to a full scan
	}
	return null;
}

function readFileOrEmpty(filePath: string): string {
	try { return fs.readFileSync(filePath, "utf8"); } catch { return ""; }
}

async function readFileOrEmptyAsync(filePath: string): Promise<string> {
	try { return await fs.promises.readFile(filePath, "utf8"); } catch { return ""; }
}

/** The current snapshot. */
export function readPoolSnapshotSync(ctx: GoalFileContext): PoolSnapshot | null {
	return parseSnapshot(readFileOrEmpty(goalPoolSnapshotPath(ctx)));
}

export async function readPoolSnapshotAsync(ctx: GoalFileContext): Promise<PoolSnapshot | null> {
	return parseSnapshot(await readFileOrEmptyAsync(goalPoolSnapshotPath(ctx)));
}

/** Open goals of a snapshot, keyed by id (complete goals are not in the pool). */
export function poolFromSnapshot(snapshot: PoolSnapshot): Map<string, GoalRecord> {
	const pool = new Map<string, GoalRecord>();
	for (const goal of snapshot.goals) {
		if (goal.status === "complete") continue;
		pool.set(goal.id, goal);
	}
	return pool;
}

const goalFileName = (goal: GoalRecord): string => path.posix.basename(normalizeRelPath(goal.activePath ?? ""));

function stampOf(stat: fs.Stats): string {
	return `${stat.mtimeMs}:${stat.size}`;
}

function stampGoals(root: string, goals: GoalRecord[]): Record<string, string> {
	const stamps: Record<string, string> = {};
	for (const goal of goals) {
		const name = goalFileName(goal);
		try { stamps[name] = stampOf(fs.lstatSync(path.join(root, name))); } catch { /* no stamp: scan next time */ }
	}
	return stamps;
}

/**
 * False when a goal file was edited or replaced since the snapshot: by hand, by
 * `git pull` or a copy. Editing in place leaves the folder's own mtime alone.
 */
export function snapshotFilesUnchangedSync(root: string, snapshot: PoolSnapshot): boolean {
	return snapshot.goals.every(goal => {
		const name = goalFileName(goal);
		try { return snapshot.stamps?.[name] === stampOf(fs.lstatSync(path.join(root, name))); } catch { return false; }
	});
}

export async function snapshotFilesUnchangedAsync(root: string, snapshot: PoolSnapshot): Promise<boolean> {
	const same = await Promise.all(snapshot.goals.map(async goal => {
		const name = goalFileName(goal);
		try { return snapshot.stamps?.[name] === stampOf(await fs.promises.lstat(path.join(root, name))); } catch { return false; }
	}));
	return same.every(Boolean);
}

/** True when the snapshot's goal file names equal the active_goal files in `names`. */
export function snapshotMatchesNames(names: string[], snapshot: PoolSnapshot): boolean {
	const remaining = new Set(names.filter(isActiveGoalFileName));
	for (const goal of snapshot.goals) {
		const name = path.posix.basename(normalizeRelPath(goal.activePath ?? ""));
		if (isActiveGoalFileName(name) && !remaining.delete(name)) return false;
	}
	return remaining.size === 0;
}

export function snapshotMatchesDirSync(root: string, snapshot: PoolSnapshot): boolean {
	try {
		return snapshotMatchesNames(fs.readdirSync(root), snapshot);
	} catch {
		return false;
	}
}

export async function snapshotMatchesDirAsync(root: string, snapshot: PoolSnapshot): Promise<boolean> {
	try {
		return snapshotMatchesNames(await fs.promises.readdir(root), snapshot);
	} catch {
		return false;
	}
}

/** Make sure the snapshot's directory exists (only needed for an external pool). */
function prepareSnapshotDirectory(ctx: GoalFileContext): void {
	if (isExternalGoalStorage(ctx)) ensureGoalStorageDirectory(ctx, ".pi/goals/.metadata");
}

/** Goals dirs whose legacy snapshot this process has already removed (or found absent). */
const legacyRemoved = new Set<string>();

/**
 * Best-effort removal of the legacy in-dir snapshot after a write to the new
 * location. Once per goals dir per process: every later write would only
 * repeat a failing unlink.
 */
function removeLegacySnapshot(root: string): void {
	if (legacyRemoved.has(root)) return;
	try {
		fs.unlinkSync(legacyPath(root));
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code !== "ENOENT") return; // try again on the next write
	}
	legacyRemoved.add(root);
}

function writeSnapshotSync(ctx: GoalFileContext, root: string, snapshot: PoolSnapshot): void {
	prepareSnapshotDirectory(ctx);
	writeFileAtomicSync(goalPoolSnapshotPath(ctx), JSON.stringify(snapshot));
	removeLegacySnapshot(root);
}

export function writePoolSnapshotSync(ctx: GoalFileContext, root: string, goals: GoalRecord[]): void {
	try {
		writeSnapshotSync(ctx, root, { version: 1, dirMtimeMs: fs.lstatSync(root).mtimeMs, goals, stamps: stampGoals(root, goals) });
	} catch {
		// best-effort
	}
}

export async function writePoolSnapshotAsync(ctx: GoalFileContext, root: string, goals: GoalRecord[]): Promise<void> {
	try {
		const rootStat = await fs.promises.lstat(root);
		prepareSnapshotDirectory(ctx);
		await writeFileAtomic(goalPoolSnapshotPath(ctx), JSON.stringify({ version: 1, dirMtimeMs: rootStat.mtimeMs, goals, stamps: stampGoals(root, goals) } satisfies PoolSnapshot));
		removeLegacySnapshot(root);
	} catch {
		// best-effort
	}
}

/** Merge a delta (a written goal or a removal) into the persisted snapshot. */
export function updatePoolSnapshotSync(ctx: GoalFileContext, root: string, mutate: (goals: GoalRecord[]) => GoalRecord[]): void {
	const snapshot = readPoolSnapshotSync(ctx);
	if (!snapshot) return; // no snapshot yet: the next cold read scans and writes one
	const before = new Set(snapshot.goals);
	snapshot.goals = mutate(snapshot.goals);
	// Stamp only what was just written: restamping the rest would hide an edit made to them outside pi.
	snapshot.stamps = { ...snapshot.stamps, ...stampGoals(root, snapshot.goals.filter(goal => !before.has(goal))) };
	// A file may have arrived from outside: have the next cold read check the names.
	snapshot.dirMtimeMs = -1;
	try {
		writeSnapshotSync(ctx, root, snapshot);
	} catch {
		// best-effort
	}
}
