/**
 * Hooks a user module can use to decide: beforeComplete, beforeTaskStart and
 * onAuditResult. Each returns nothing (carry on), { note } or { block }.
 * beforeComplete may also return { approve }. A hook that throws or is too
 * slow is skipped and shows in /goal-status. This file loads only when a
 * module is set.
 */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { getUserModules, loadingUserModules, reportUserModuleError, type UserModuleSetting } from "./goal-user-module.ts";
import { RESERVED_INSTRUCTION_TEXT } from "./settings/schema.ts";
import type { GoalCore } from "./goal-state.ts";
import { inTurn } from "./goal-startup.ts";

export const HOOK_TIMEOUT_MS = 30_000;
const NOTE_MAX_CHARS = 2_000;
const reserved = new RegExp(RESERVED_INSTRUCTION_TEXT.source, "gi");

export interface HookOutcome { block?: string; approve?: string; notes: string[] }
type HookName = "beforeComplete" | "beforeTaskStart" | "onAuditResult";

/** Text from a module, as a note or reason: trimmed, cut, and without goal markers or approval tags. */
const clean = (value: unknown): string => typeof value === "string" ? value.replace(reserved, "").trim().slice(0, NOTE_MAX_CHARS) : "";

function withTimeout<T>(work: Promise<T>, ms: number, stop: AbortController): Promise<T> {
	return new Promise((resolve, reject) => {
		const timer = setTimeout(() => { stop.abort(); reject(new Error(`took longer than ${ms / 1000}s`)); }, ms);
		work.then(resolve, reject).finally(() => clearTimeout(timer));
	});
}

/** Run one hook in every module, in order. The first block wins and stops the rest. */
export async function runDecisionHooks(setting: UserModuleSetting, name: HookName, subject: unknown, context: Record<string, unknown>, options: { timeoutMs?: number } = {}): Promise<HookOutcome> {
	const outcome: HookOutcome = { notes: [] };
	getUserModules(setting);
	await loadingUserModules(setting);
	for (const mod of getUserModules(setting) as Array<Partial<Record<HookName, (a: unknown, b: unknown) => unknown>>>) {
		if (typeof mod[name] !== "function") continue;
		let answer: unknown;
		try {
			// The hook gets copies, so it cannot change the goal's own state.
			const stop = new AbortController();
			answer = await withTimeout(Promise.resolve(mod[name]!(structuredClone(subject), { ...structuredClone(context), signal: stop.signal })), options.timeoutMs ?? HOOK_TIMEOUT_MS, stop);
		} catch (error) {
			reportUserModuleError(name, error);
			continue;
		}
		if (!answer || typeof answer !== "object") continue;
		const { block, approve, note } = answer as Record<string, unknown>;
		if (clean(note)) outcome.notes.push(clean(note));
		if (clean(block)) return { ...outcome, block: clean(block), approve: undefined };
		if (name === "beforeComplete" && clean(approve)) outcome.approve = clean(approve);
	}
	return outcome;
}

/** The goal as hooks see it: the same public model the dashboard and the host RPC use. */
export async function hookGoal(core: unknown, ctx: ExtensionContext, goalId: string, objective: string): Promise<{ id: string; objective: string; taskTree?: Array<{ id: string }> }> {
	try {
		const goal = (await inTurn(() => import("./goal-rpc.ts"))).buildGoalRpcSnapshot(core as GoalCore, ctx).goal;
		if (goal?.id === goalId) return goal;
	} catch { /* A stale session: give the hook the basics. */ }
	return { id: goalId, objective };
}
