/**
 * Random sequences of goal tools, commands, reloads and restarts against the real extension,
 * with rules that must hold after every step: nothing throws, the goals on disk match the ones
 * in memory, task lists stay well formed, and a restart brings the same goal back.
 * Also checked after every step: the host RPC answers every request (valid or not) and agrees with the
 * goal in memory, the dashboard fits any terminal width, and every token a turn or an audit reports is
 * counted once. Scale up with FUZZ_FROM, FUZZ_TO and FUZZ_STEPS; a failure names the seed and the steps.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, rmSync } from "node:fs";
import path from "node:path";
import { tempDir } from "./support/fs.ts";
import { createExtensionHarness } from "./support/extension-harness.ts";
import { readActiveGoalPool } from "../extensions/storage/goal-files.ts";
import { random } from "./support/cache-walk.ts";
import { visibleWidth } from "@earendil-works/pi-tui";
import { renderGoalWidgetLines } from "../extensions/widgets/goal-widget.ts";
import { createMockTheme } from "./support/tui-test-utils.ts";
import { GOAL_RPC_REPLY_PREFIX, GOAL_RPC_REQUEST } from "../extensions/goal-startup.ts";

const FROM = Number(process.env.FUZZ_FROM ?? 1);
const TO = Number(process.env.FUZZ_TO ?? 30);
const STEPS = Number(process.env.FUZZ_STEPS ?? 40);

const STATUSES = new Set(["active", "paused", "blocked", "budget_limited", "complete"]);
const TASK_STATUSES = new Set(["pending", "in_progress", "complete", "skipped", "completed", "started"]);
const AUDIT_TOKENS = 7;
const approved = { approved: true, disapproved: false, output: "ok\n<approved/>", model: "mock", tokens: AUDIT_TOKENS };
const disapproved = { approved: false, disapproved: true, output: "no\n<disapproved/>", model: "mock", tokens: AUDIT_TOKENS };

function flatten(tasks: any[] | undefined, out: any[] = []): any[] {
	for (const task of tasks ?? []) { out.push(task); flatten(task.subtasks, out); }
	return out;
}

type Op = { t: string; r: number; n: number };
const OPS = ["create", "create", "tasks", "task", "task", "task", "pause", "resume", "block", "complete", "turn", "get", "focus", "unfocus", "status", "clear", "reload", "restart", "direct", "audit", "rpc", "rpc", "render"];

function generate(seed: number, steps: number): Op[] {
	const rand = random(seed);
	return Array.from({ length: steps }, () => ({ t: OPS[Math.floor(rand() * OPS.length)]!, r: rand(), n: Math.floor(rand() * 1000) }));
}

/** Run the operations against a fresh project. Throws on the first broken rule. */
async function execute(ops: Op[], seed: number, log: string[] = []): Promise<void> {
	const cwd = tempDir("goal-lifecycle-fuzz-");
	mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
	const sessionId = `fuzz-${seed}`;
	let audit = approved;
	const listeners = new Map<string, Set<(value: unknown) => void>>();
	const bus = {
		on(channel: string, handler: (value: unknown) => void) { const set = listeners.get(channel) ?? new Set(); set.add(handler); listeners.set(channel, set); return () => { set.delete(handler); }; },
		emit(channel: string, value: unknown) { for (const handler of [...(listeners.get(channel) ?? [])]) handler(value); },
	};
	/** Sends a host request and waits for the reply; a request nobody answers fails the walk. */
	const rpc = (request: Record<string, unknown>) => new Promise<any>((resolve, reject) => {
		const requestId = `r${Math.random().toString(16).slice(2)}`;
		const timer = setTimeout(() => reject(new Error(`no RPC reply to ${JSON.stringify(request)}`)), 5000);
		const off = bus.on(`${GOAL_RPC_REPLY_PREFIX}${requestId}`, (value) => { off(); clearTimeout(timer); resolve(value); });
		bus.emit(GOAL_RPC_REQUEST, { v: 1, requestId, sessionId, ...request });
	});
	/** Tokens the walk has handed to each goal, by the rules: a turn counts while the goal is active, an audit always counts. */
	const owed = new Map<string, number>();
	// The session file: what earlier processes appended, then what this one appends.
	let carried: unknown[] = [];
	const options = (restarted: boolean) => ({ cwd, hasUI: false, sessionId, pi: { events: bus }, runCompletionAuditor: async (args: any) => { owed.set(args.goal.id, (owed.get(args.goal.id) ?? 0) + AUDIT_TOKENS); return audit; }, ...(restarted ? { sessionEntries: () => [...carried, ...h.entries] } : {}) });
	// The walk changes settings through RPC; the global ones must land in this project's folder, not the real home.
	const globalSettings = process.env.PI_GOAL_GLOBAL_SETTINGS_FILE;
	process.env.PI_GOAL_GLOBAL_SETTINGS_FILE = path.join(cwd, "global-settings.json");
	let h = createExtensionHarness(options(false));
	/** Tool replies are read by the model: they must not leak internals. */
	const call = async (name: string, params: unknown) => {
		const result: any = await h.callTool(name, params);
		const text = (result?.content ?? []).map((block: any) => block?.text ?? "").join("\n");
		assert.doesNotMatch(text, /undefined|\[object Object\]|NaN|Infinity/, `${name} replied with a leaked value: ${text.slice(0, 200)}`);
		return result;
	};
	/** One model turn: it is paid to the goal that was active when it started, even if the goal stops during it. */
	const runTurn = async (r: number, during: () => Promise<void>) => {
		const goal = h.core.state.goal;
		const usage = { input: Math.floor(r * 100), output: 1 + Math.floor(r * 37), cacheRead: 500, cacheWrite: 50 };
		await h.emit("turn_start", {});
		await during();
		await h.emit("turn_end", { message: { role: "assistant", stopReason: "stop", usage } });
		if (goal && goal.status === "active") owed.set(goal.id, (owed.get(goal.id) ?? 0) + usage.input + usage.output);
	};
	const RPC_ACTIONS = ["pause", "resume", "refresh", "auditor.on", "auditor.off", "audit.abort", "focus", "task.complete", "command", "settings.set", "settings.unset", "nope", 7, null];
	const SETTING_PATHS: string[][] = [["disableTasks"], ["idleContinuationBackoff"], ["maxAutonomousRuns"], ["oracle", "enabled"], ["nope"], []];
	const SETTING_VALUES = [true, false, 3, "yes", null, { a: 1 }];
	const rpcStep = async (n: number, r: number) => {
		const goal = h.core.state.goal;
		const snapshot = await rpc({ method: "snapshot" });
		assert.equal(snapshot.ok, true, `snapshot failed: ${JSON.stringify(snapshot.error)}`);
		assert.equal(JSON.parse(JSON.stringify(snapshot.data)).sessionId, sessionId);
		assert.doesNotMatch(JSON.stringify(snapshot.data), /undefined|NaN|\[object Object\]/, "snapshot leaks a bad value");
		if (goal && snapshot.data.goal) {
			assert.equal(snapshot.data.goal.id, goal.id);
			assert.equal(snapshot.data.goal.usage.tokens, goal.usage.tokensUsed, "snapshot tokens differ from the goal");
			assert.equal(snapshot.data.goal.taskTree.length, flatten(goal.taskList?.tasks).length, "snapshot task tree differs from the goal");
		}
		// Valid and invalid requests alike get a typed reply, never silence and never a thrown error.
		const ids = flatten(goal?.taskList?.tasks).map(task => task.id);
		const name = RPC_ACTIONS[n % RPC_ACTIONS.length];
		const requests: Array<Record<string, unknown>> = [
			{ method: "action", params: { name, goalId: goal?.id ?? "none", taskId: ids[n % Math.max(1, ids.length)] ?? "t0", evidence: "checked", id: [...h.commands.keys()].filter(id => id !== "goal-settings")[n % h.commands.size] ?? "nope", args: r < 0.5 ? "" : "text", scope: n % 3 === 0 ? "global" : "project", path: SETTING_PATHS[n % SETTING_PATHS.length], value: SETTING_VALUES[Math.floor(r * 100) % SETTING_VALUES.length] } },
			{ method: "settings" },
			{ method: r < 0.5 ? "bogus" : "snapshot", params: r < 0.5 ? undefined : null },
			{ method: "action", params: "not an object" },
			{ method: "action" },
			{ v: 2, method: "snapshot" },
			{ method: "snapshot", sessionId: "someone-else" },
		];
		for (const request of requests) {
			const reply = await rpc(request);
			assert.equal(typeof reply.ok, "boolean", `untyped reply to ${JSON.stringify(request)}`);
			if (!reply.ok) assert.match(reply.error?.code ?? "", /^(invalid_request|session_mismatch|unavailable|unknown_method|unknown_action|not_focused|not_found|not_active|rejected|failed)$/, `bad error code for ${JSON.stringify(request)}`);
		}
	};
	/** The dashboard at any terminal width: it never draws past the edge and never throws. */
	const renderStep = (n: number, r: number) => {
		const goal = h.core.state.goal;
		const width = 1 + (n % 160);
		for (const expanded of [false, true]) {
			const lines = renderGoalWidgetLines(goal as any, createMockTheme(), width, { expanded, openGoalCount: r < 0.5 ? 0 : 3, terminalRows: 1 + (n % 60) });
			for (const line of lines) assert.ok(visibleWidth(line) <= width, `a dashboard line is ${visibleWidth(line)} wide at width ${width}: ${JSON.stringify(line)}`);
		}
	};
	try {
		await h.sessionStart();
		for (const [step, { t: op, r, n }] of ops.entries()) {
			const before = h.core.state.goal ? { id: h.core.state.goal.id, status: h.core.state.goal.status } : undefined;
			log.push(`${step}:${op}${before ? `[${before.id.slice(-4)} ${before.status}]` : ""}`);
			const ids = flatten(h.core.state.goal?.taskList?.tasks).map(task => task.id);
			const choose = <T>(items: readonly T[]): T => items[n % items.length]!;
			switch (op) {
				case "create": await call("create_goal", { objective: `Objective ${step}: ${"do the thing ".repeat(1 + (n % 4))}` }); break;
				case "direct": await h.runCommand("goal-direct", `Direct objective ${step}`); break;
				case "tasks": await call("set_goal_tasks", { tasks: Array.from({ length: 1 + (n % 4) }, (_, i) => ({ id: `t${i}`, title: `Task ${i} of step ${step}`, ...(r < 0.3 ? { subtasks: [{ id: `t${i}s`, title: `Sub ${i}` }] } : {}) })), block_completion: r < 0.5 }); break;
				case "task": await call("update_goal_task", { task_id: r < 0.15 ? "nope" : choose([...ids, "t0", "t1"]), status: choose(["start", "complete", "skipped", "pending"] as const), evidence: "checked", reason: "user said so" }); break;
				case "pause": await call("update_goal", { status: "paused", reason: "fuzz" }); break;
				case "resume": await h.runCommand("goal-resume"); break;
				case "block": await call("update_goal", { status: "blocked", reason: "fuzz" }); break;
				case "complete": {
					// The turn that completes the goal is still paid for (#203), whatever the audit says.
					const turn = await runTurn(r, async () => { await call("update_goal", { status: "complete" }); });
					void turn;
					break;
				}
				case "turn": await runTurn(r, async () => {}); break;
				case "rpc": await rpcStep(n, r); break;
				case "render": renderStep(n, r); break;
				case "get": await call("get_goal", {}); break;
				case "focus": await h.runCommand("goal-focus"); break;
				case "unfocus": await h.runCommand("goal-unfocus"); break;
				case "status": await h.runCommand("goal-status", "verbose"); break;
				case "clear": await h.runCommand("goal-clear"); break;
				case "audit": audit = audit === approved ? disapproved : approved; break;
				case "reload": await h.sessionStart("reload"); break;
				case "restart": {
					const goal = h.core.state.goal;
					const snapshot = goal ? JSON.stringify({ id: goal.id, objective: goal.objective, tasks: flatten(goal.taskList?.tasks).map(t => [t.id, t.status]) }) : undefined;
					carried = [...carried, ...h.entries];
					await h.emit("session_shutdown", { reason: "resume" }); // Pi ends the old session before the new one starts, on the same event bus
					delete (globalThis as any)[Symbol.for("pi-goal-x.liveRetention")];
					h = createExtensionHarness(options(true));
					await h.sessionStart("resume");
					const now = h.core.state.goal;
					if (goal && goal.status !== "complete" && snapshot && now) {
						assert.equal(JSON.stringify({ id: now.id, objective: now.objective, tasks: flatten(now.taskList?.tasks).map(t => [t.id, t.status]) }), snapshot, "a restart changed the focused goal");
					}
					break;
				}
			}

			// Rules after every step.
			const goal = h.core.state.goal;
			if (goal) {
				assert.ok(STATUSES.has(goal.status), `unknown status ${goal.status}`);
				const all = flatten(goal.taskList?.tasks);
				assert.equal(new Set(all.map(task => task.id)).size, all.length, "task ids are not unique");
				for (const task of all) assert.ok(TASK_STATUSES.has(task.status), `unknown task status ${task.status}`);
				assert.ok((goal.usage?.tokensUsed ?? 0) >= 0, "negative token use");
				assert.equal(goal.usage?.tokensUsed ?? 0, owed.get(goal.id) ?? 0, `tokens counted for ${goal.id} differ from what its turns and audits reported`);
			}
			const pool = readActiveGoalPool({ cwd });
			for (const record of pool.values()) {
				assert.ok(STATUSES.has(record.status), `unknown status on disk ${record.status}`);
				assert.notEqual(record.status, "complete", "a completed goal is still in the active folder");
			}
			if (goal && goal.status !== "complete") {
				const onDisk = pool.get(goal.id);
				assert.ok(onDisk, `the focused goal ${goal.id} is not on disk`);
				assert.equal(onDisk!.objective, goal.objective, "objective on disk differs from memory");
				assert.equal(onDisk!.status, goal.status, "status on disk differs from memory");
			}
		}
	} finally {
		if (globalSettings === undefined) delete process.env.PI_GOAL_GLOBAL_SETTINGS_FILE; else process.env.PI_GOAL_GLOBAL_SETTINGS_FILE = globalSettings;
		rmSync(cwd, { recursive: true, force: true });
	}
}

/** Remove operations while the walk still fails the same way. */
async function shrink(ops: Op[], seed: number): Promise<Op[]> {
	const signature = (error: unknown): string => String((error as Error)?.message ?? error).split("\n", 1)[0]!.replace(/\d+/g, "#");
	const failure = async (candidate: Op[]): Promise<string | undefined> => { try { await execute(candidate, seed); return undefined; } catch (error) { return signature(error); } };
	const target = await failure(ops);
	if (target === undefined) return ops;
	let current = ops;
	let chunk = Math.ceil(current.length / 2);
	while (chunk >= 1) {
		let reduced = false;
		for (let start = 0; start < current.length; start += chunk) {
			const candidate = [...current.slice(0, start), ...current.slice(start + chunk)];
			if (candidate.length && await failure(candidate) === target) { current = candidate; reduced = true; start -= chunk; }
		}
		if (!reduced) chunk = Math.floor(chunk / 2);
	}
	return current;
}

async function walk(seed: number): Promise<void> {
	const ops = generate(seed, STEPS);
	const log: string[] = [];
	try {
		await execute(ops, seed, log);
	} catch (error) {
		const small = await shrink(ops, seed);
		throw new Error(`seed ${seed}: ${(error as Error)?.stack ?? error}\nshrunk to ${small.length} of ${ops.length} operations: ${small.map(op => op.t).join(" ")}\n${JSON.stringify(small)}`, { cause: error });
	}
}

for (let seed = FROM; seed <= TO; seed++) test(`goal lifecycle walk, seed ${seed}`, { timeout: 60000 }, () => walk(seed));
