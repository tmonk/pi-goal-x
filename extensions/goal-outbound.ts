/**
 * Where goal events go besides the ledger: your module's onEvent, shell hooks
 * and sinks (a log file, a webhook, a markdown note per finished goal). It
 * loads only when one of them is set, and nothing here ever holds up a goal:
 * a problem is recorded for /goal-status and the session carries on.
 */
import { spawn } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { goalStorageContext, type GoalStorageContext } from "./storage/goal-root.ts";
import { parseGoalFile } from "./storage/goal-files.ts";
import { goalRuntimeEvents, latestSettledAuditorResultForGoal, type GoalLedgerEvent } from "./goal-ledger.ts";
import { userModuleFile } from "./goal-user-module.ts";
import { killProcessGroup } from "./goal-verify-command.ts";
import { loadGoalSettings } from "./settings/resolve.ts";
import type { GoalRecord, GoalTask } from "./goal-record.ts";
import type { GoalCore } from "./goal-state.ts";
import { inTurn } from "./goal-startup.ts";

export const HOOK_LIMIT = 4;
/** Milliseconds a shell hook and a webhook get. Tests shorten them. */
export const limits = { hookMs: 30_000, webhookMs: 5_000 };

/** Deliveries, webhooks and async onEvent calls still going. */
const pending = new Set<Promise<unknown>>();
function track(work: Promise<unknown>): void {
	pending.add(work);
	void work.finally(() => pending.delete(work));
}

/** At shutdown: give what is still being sent a little time, so the process does not exit under it. */
export async function flushOutbound(ms = limits.webhookMs): Promise<void> {
	let timer: NodeJS.Timeout | undefined;
	let late = false;
	const timeout = new Promise<void>(done => { timer = setTimeout(() => { late = true; done(); }, ms); });
	// A delivery adds its webhook and onEvent calls while it runs, so look again until none are left.
	while (pending.size && !late) await Promise.race([Promise.allSettled([...pending]), timeout]);
	clearTimeout(timer);
}

/** `deliver` in the background. A failure never reaches the session. */
export function send(...args: Parameters<typeof deliver>): void {
	track(deliver(...args).catch(() => {}));
}

const status = { running: 0, dropped: 0, problems: {} as Record<string, string> };

/** For /goal-status: how many hooks ran too many at once, and the last problem of each part. */
export function outboundStatus(): { dropped: number; problems: Record<string, string> } {
	return { dropped: status.dropped, problems: { ...status.problems } };
}
const problem = (where: string, error: unknown) => { status.problems[where] = error instanceof Error ? error.message : String(error); };

/** Runs a hook somewhere else than here: a Pi Roam session's own machine. Resolves with what went wrong, if anything. */
export type HookRunner = (command: string, input: string, env: Record<string, string>, timeoutMs: number) => Promise<string | undefined>;

/** Run one shell hook: the event is on standard input, and a few PI_GOAL_* variables describe it. */
function runHook(command: string, cwd: string, event: GoalLedgerEvent, elsewhere?: HookRunner): void {
	status.running++;
	const env = { PI_GOAL_EVENT: event.type, PI_GOAL_ID: "goalId" in event ? event.goalId : "", PI_GOAL_PROJECT: cwd };
	if (elsewhere) {
		const failed = (error: unknown) => { if (error) problem(`hooks.${event.type}`, error); };
		track(elsewhere(command, JSON.stringify(event), env, limits.hookMs).then(failed, failed).finally(() => void status.running--));
		return;
	}
	const child = spawn(command, { cwd, shell: true, stdio: ["pipe", "ignore", "pipe"], windowsHide: true, detached: process.platform !== "win32",
		env: { ...process.env, ...env } });
	let stderr = "";
	let done = false;
	const finish = (error?: string) => {
		if (done) return;
		done = true;
		clearTimeout(timer);
		status.running--;
		if (error) problem(`hooks.${event.type}`, error);
	};
	const timer = setTimeout(() => { killProcessGroup(child); finish(`${command} took longer than ${limits.hookMs / 1000}s`); }, limits.hookMs);
	timer.unref?.();
	child.stderr?.on("data", chunk => { stderr = (stderr + chunk).slice(-300); });
	child.stdin?.on("error", () => {});
	child.stdin?.end(JSON.stringify(event));
	child.on("error", error => finish(error.message));
	child.on("close", code => finish(code === 0 ? undefined : `${command} exited with code ${code}${stderr ? `: ${stderr.trim()}` : ""}`));
}

function taskLines(tasks: GoalTask[] | undefined, depth = 0): string[] {
	return (tasks ?? []).flatMap(task => [
		`${"  ".repeat(depth)}- [${task.status === "complete" ? "x" : task.status === "skipped" ? "-" : " "}] ${task.title}${task.evidence ? `: ${task.evidence}` : task.skipReason ? ` (skipped: ${task.skipReason})` : ""}`,
		...taskLines(task.subtasks, depth + 1),
	]);
}

/** A markdown note for a finished goal, written once to `<folder>/<date>-<goal id>.md`. */
function writeNote(folder: string, at: GoalStorageContext, event: GoalLedgerEvent): void {
	if ((event.type !== "goal_completed" && event.type !== "goal_aborted") || !event.archivePath) return;
	const goal: GoalRecord | null = parseGoalFile(path.resolve(at.cwd, event.archivePath));
	if (!goal) return;
	const audit = latestSettledAuditorResultForGoal(goalRuntimeEvents(at, goal.id), goal.id);
	const lines = [`# ${goal.objective.split("\n")[0]}`, "", `Goal ${goal.id}, ${event.type === "goal_completed" ? "completed" : `aborted (${(event as { reason?: string }).reason ?? "no reason"})`} ${event.at}.`,
		`Used ${goal.usage.tokensUsed} tokens in ${Math.round(goal.usage.activeSeconds / 60)} minutes.`, "", "## Objective", "", goal.objective];
	if (goal.taskList?.tasks.length) lines.push("", "## Tasks", "", ...taskLines(goal.taskList.tasks));
	if (audit) lines.push("", `## Audit (${audit.verdict})`, "", audit.report);
	const file = path.join(userModuleFile(folder), `${event.at.slice(0, 10)}-${goal.id}.md`);
	fs.mkdirSync(path.dirname(file), { recursive: true });
	fs.writeFileSync(`${file}.tmp`, `${lines.join("\n")}\n`);
	fs.renameSync(`${file}.tmp`, file);
}

/** Send a batch of goal events to everything that is set. `at` is read while the context is live: it may be stale by now. */
export async function deliver(core: GoalCore, ctx: ExtensionContext, events: readonly GoalLedgerEvent[], fresh = false, at: GoalStorageContext = goalStorageContext(ctx), elsewhere?: HookRunner): Promise<void> {
	const settings = loadGoalSettings(at.cwd);
	if (fresh) { status.dropped = 0; status.problems = {}; }
	if (settings.module) {
		const module = await inTurn(() => import("./goal-user-module.ts"));
		if (fresh) module.resetUserModule();
		module.getUserModules(settings.module);
		await module.loadingUserModules(settings.module);
		// The goal model comes from the host RPC snapshot, built only for a module whose onEvent asks for a second argument.
		const rpc = module.getUserModules(settings.module).some(mod => (mod.onEvent?.length ?? 0) > 1) ? await inTurn(() => import("./goal-rpc.ts")) : undefined;
		track(module.sendEventToUserModule(settings.module, events, () => { try { return rpc?.buildGoalRpcSnapshot(core, ctx).goal; } catch { return undefined; } }));
	}
	for (const event of events) {
		const command = settings.hooks?.[event.type];
		if (!command) continue;
		if (status.running >= HOOK_LIMIT) status.dropped++;
		else try { runHook(command, at.cwd, event, elsewhere); } catch (error) { problem(`hooks.${event.type}`, error); }
	}
	const { jsonl, webhook, markdown } = settings.sinks ?? {};
	if (jsonl && events.length) {
		try {
			const file = userModuleFile(jsonl);
			fs.mkdirSync(path.dirname(file), { recursive: true });
			fs.appendFileSync(file, events.map(event => `${JSON.stringify({ v: 1, project: at.cwd, event })}\n`).join(""));
		} catch (error) { problem("sinks.jsonl", error); }
	}
	if (webhook && events.length) {
		track(fetch(webhook, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ v: 1, project: at.cwd, events }), signal: AbortSignal.timeout(limits.webhookMs) })
			.then(response => { if (!response.ok) problem("sinks.webhook", `HTTP ${response.status}`); }, error => problem("sinks.webhook", error)));
	}
	if (markdown) for (const event of events) try { writeNote(markdown, at, event); } catch (error) { problem("sinks.markdown", error); }
}
