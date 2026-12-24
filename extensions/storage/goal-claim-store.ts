/** Which session is working on a goal: a live holder keeps it, a dead or gone-quiet holder does not. */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { nowIso } from "../goal-record.ts";
import { acquireFileLock, pidAlive } from "./file-lock.ts";
import { writeFileAtomicSync } from "./atomic-rename.ts";
import { ensureGoalStorageDirectory, goalStoragePath, isExternalGoalStorage, type GoalStorageContext } from "./goal-root.ts";
import { safeLockName } from "./goal-lock.ts";

export const CLAIM_DIR = ".pi/goals/.claims";
/** Long enough that one long autonomous turn is not mistaken for an abandoned goal. */
export const CLAIM_HEARTBEAT_TTL_MS = 15 * 60_000;
/** Renews closer than this are skipped, so a busy session does not write a file every turn. */
export const CLAIM_RENEW_MIN_INTERVAL_MS = 20_000;

export interface GoalClaim {
	version: 1;
	goalId: string;
	sessionId: string;
	pid: number;
	host: string;
	cwd: string;
	claimedAt: string;
	heartbeatAt: string;
	takenFrom?: { sessionId: string; pid: number; at: string };
}

export interface ClaimIdentity {
	sessionId: string;
	pid: number;
	host: string;
	cwd: string;
}

export interface ClaimProbe {
	now(): number;
	pidAlive(pid: number): boolean;
	host: string;
}

export type ClaimStanding =
	| { kind: "ours"; claim: GoalClaim }
	| { kind: "free"; claim: null }
	| { kind: "stale"; claim: GoalClaim }
	| { kind: "held"; claim: GoalClaim };

const liveProbe: ClaimProbe = { now: Date.now, pidAlive, host: os.hostname() };

export function claimIdentity(ctx: GoalStorageContext): ClaimIdentity {
	return {
		sessionId: ctx.sessionManager?.getSessionId() ?? "unknown-session",
		pid: process.pid,
		host: os.hostname(),
		cwd: ctx.cwd,
	};
}

export function claimPath(ctx: GoalStorageContext, goalId: string): string {
	return path.join(goalStoragePath(ctx, CLAIM_DIR), `${safeLockName(goalId)}.claim.json`);
}

function claimDirectory(ctx: GoalStorageContext): string {
	const dir = goalStoragePath(ctx, CLAIM_DIR);
	if (isExternalGoalStorage(ctx)) ensureGoalStorageDirectory(ctx, CLAIM_DIR, false);
	else fs.mkdirSync(dir, { recursive: true });
	return dir;
}

function asClaim(value: unknown, goalId: string): GoalClaim | null {
	if (!value || typeof value !== "object") return null;
	const raw = value as Record<string, unknown>;
	if (raw.version !== 1 || raw.goalId !== goalId) return null;
	if (typeof raw.sessionId !== "string" || !raw.sessionId) return null;
	if (typeof raw.pid !== "number" || !Number.isInteger(raw.pid) || raw.pid <= 0) return null;
	if (typeof raw.host !== "string" || typeof raw.cwd !== "string") return null;
	if (typeof raw.claimedAt !== "string" || typeof raw.heartbeatAt !== "string") return null;
	if (!Number.isFinite(Date.parse(raw.heartbeatAt))) return null;
	return raw as unknown as GoalClaim;
}

export function readGoalClaim(ctx: GoalStorageContext, goalId: string): GoalClaim | null {
	try {
		return asClaim(JSON.parse(fs.readFileSync(claimPath(ctx, goalId), "utf8")), goalId);
	} catch {
		// A claim we cannot read must not keep a goal locked out of use.
		return null;
	}
}

export function claimIsHeld(claim: GoalClaim, at: ClaimProbe = liveProbe): boolean {
	// Off-host pids are not ours to read, so those claims live on the heartbeat alone.
	const processAlive = claim.host === at.host ? at.pidAlive(claim.pid) : true;
	return processAlive && at.now() - Date.parse(claim.heartbeatAt) < CLAIM_HEARTBEAT_TTL_MS;
}

export function claimStanding(ctx: GoalStorageContext, goalId: string, self: ClaimIdentity, at: ClaimProbe = liveProbe): ClaimStanding {
	const claim = readGoalClaim(ctx, goalId);
	if (!claim) return { kind: "free", claim: null };
	if (claim.sessionId === self.sessionId) return { kind: "ours", claim };
	return claimIsHeld(claim, at) ? { kind: "held", claim } : { kind: "stale", claim };
}

function writeClaim(ctx: GoalStorageContext, claim: GoalClaim): void {
	writeFileAtomicSync(claimPath(ctx, claim.goalId), `${JSON.stringify(claim, null, "\t")}\n`, { mode: 0o600 });
}

/** Take the goal, or report the live session holding it; a live holder's goal is never taken. */
export function claimGoal(ctx: GoalStorageContext, goalId: string, self: ClaimIdentity = claimIdentity(ctx)): ClaimResult {
	const dir = claimDirectory(ctx);
	const lock = acquireFileLock(path.join(dir, `${safeLockName(goalId)}.claim.lock`), {
		attempts: 8,
		retryMs: 1,
		staleTtlMs: 30_000,
		timeoutError: () => new Error(`Timed out claiming goal ${goalId}; another session is claiming it right now.`),
	});
	try {
		const standing = claimStanding(ctx, goalId, self);
		if (standing.kind === "held") return { ok: false, claim: standing.claim };
		const at = nowIso();
		const previous = standing.kind === "ours" ? standing.claim : null;
		const claim: GoalClaim = {
			version: 1,
			goalId,
			sessionId: self.sessionId,
			pid: self.pid,
			host: self.host,
			cwd: self.cwd,
			claimedAt: previous?.claimedAt ?? at,
			heartbeatAt: at,
			...(standing.kind === "stale" ? { takenFrom: { sessionId: standing.claim.sessionId, pid: standing.claim.pid, at } } : {}),
		};
		writeClaim(ctx, claim);
		return {
			ok: true,
			claim,
			took: standing.kind === "ours" ? "renewed" : standing.kind === "stale" ? "reclaimed" : "new",
			...(standing.kind === "stale" ? { takenFrom: standing.claim } : {}),
		};
	} finally {
		lock.release();
	}
}

export type ClaimResult =
	| { ok: true; claim: GoalClaim; took: "new" | "renewed" | "reclaimed"; takenFrom?: GoalClaim }
	| { ok: false; claim: GoalClaim };

export function renewGoalClaim(ctx: GoalStorageContext, goalId: string, self: ClaimIdentity = claimIdentity(ctx)): void {
	const claim = readGoalClaim(ctx, goalId);
	if (!claim || claim.sessionId !== self.sessionId) return;
	if (Date.now() - Date.parse(claim.heartbeatAt) < CLAIM_RENEW_MIN_INTERVAL_MS) return;
	writeClaim(ctx, { ...claim, heartbeatAt: nowIso() });
}

export function releaseGoalClaim(ctx: GoalStorageContext, goalId: string, sessionId: string = ctx.sessionManager?.getSessionId() ?? "unknown-session"): boolean {
	const claim = readGoalClaim(ctx, goalId);
	if (!claim || claim.sessionId !== sessionId) return false;
	try {
		fs.unlinkSync(claimPath(ctx, goalId));
		return true;
	} catch {
		return false;
	}
}

export function isClaimLive(claim: GoalClaim): boolean {
	return claimIsHeld(claim);
}

export function listGoalClaims(ctx: GoalStorageContext): GoalClaim[] {
	try {
		const dir = goalStoragePath(ctx, CLAIM_DIR);
		return fs.readdirSync(dir)
			.filter(name => name.endsWith(".claim.json"))
			.map(name => {
				try {
					return asClaim(JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")), name.slice(0, -".claim.json".length));
				} catch {
					return null;
				}
			})
			.filter((claim): claim is GoalClaim => !!claim);
	} catch {
		return [];
	}
}

export function describeClaim(claim: GoalClaim): string {
	return `session ${claim.sessionId} (pid ${claim.pid}, host ${claim.host}, cwd ${claim.cwd}, last active ${claim.heartbeatAt})`;
}
