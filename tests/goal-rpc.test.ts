/**
 * Host RPC: what a host that cannot mount the terminal dashboard sees and may
 * do. A fake event bus and a temporary directory only; no user state is read.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createExtensionHarness } from "./support/extension-harness.ts";
import { GOAL_RPC_REPLY_PREFIX, GOAL_RPC_REQUEST } from "../extensions/goal-rpc-bootstrap.ts";
import type { GoalRpcReply, GoalRpcSnapshot } from "../extensions/goal-rpc.ts";

type Handler = (value: unknown) => void;

function eventBus() {
	const listeners = new Map<string, Set<Handler>>();
	return {
		on(channel: string, handler: Handler) {
			const set = listeners.get(channel) ?? new Set<Handler>();
			set.add(handler);
			listeners.set(channel, set);
			return () => { set.delete(handler); };
		},
		emit(channel: string, value: unknown) { for (const handler of [...(listeners.get(channel) ?? [])]) handler(value); },
	};
}

const tasks = {
	blockCompletion: false,
	proposedAt: new Date(0).toISOString(),
	tasks: [
		{ id: "t1", title: "Write the contract", status: "pending", verificationContract: "npm test passes", subtasks: [{ id: "t1.1", title: "Draft the schema", status: "pending" }] },
		{ id: "t2", title: "Wire the host", status: "pending" },
	],
};

async function start(objective = "Ship the web goal panel") {
	const cwd = mkdtempSync(path.join(tmpdir(), "goal-rpc-"));
	const bus = eventBus();
	const h = createExtensionHarness({ cwd, sessionEntries: [], sessionId: "rpc-session", pi: { events: bus } });
	await h.sessionStart();
	h.core.lifecycle.create({ objective, autoContinue: false, sisyphus: false, taskList: tasks as never }, h.ctx, false, "All tests pass");
	h.core.updateUI(h.ctx);
	h.core.scheduler.shutdown();
	h.core.runtime.clearContinuationState();
	const call = (request: Record<string, unknown>) => new Promise<GoalRpcReply>((resolve) => {
		const requestId = `rpc-${Math.random().toString(16).slice(2)}`;
		const off = bus.on(`${GOAL_RPC_REPLY_PREFIX}${requestId}`, (value) => { off(); resolve(value as GoalRpcReply); });
		bus.emit(GOAL_RPC_REQUEST, { v: 1, requestId, sessionId: "rpc-session", ...request });
	});
	const snapshot = async () => (await call({ method: "snapshot" })).data as GoalRpcSnapshot;
	const action = (name: string, params: Record<string, unknown> = {}) => call({ method: "action", params: { name, ...params } });
	return { ...h, call, snapshot, action, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
}

test("the snapshot carries what the terminal dashboard shows", async (t) => {
	const h = await start();
	t.after(h.cleanup);
	const s = await h.snapshot();
	assert.equal(s.v, 1);
	assert.equal(s.sessionId, "rpc-session");
	assert.equal(s.focused, true);
	assert.equal(s.goal?.title, "Ship the web goal panel");
	assert.equal(s.goal?.goalVerificationContract, "All tests pass");
	assert.equal(s.goal?.taskProgress?.total, 2);
	assert.deepEqual(s.goal?.taskTree.map((node) => [node.id, node.status, node.depth]), [["t1", "pending", 0], ["t1.1", "pending", 1], ["t2", "pending", 0]]);
	assert.equal(s.goal?.taskTree[0]?.verificationContract, "npm test passes");
	assert.deepEqual([s.auditor.mode, s.auditor.enabled, s.tasksEnabled, s.expanded, s.otherOpenGoals], ["on", true, true, false, 0]);
	assert.deepEqual(s.openGoals.map((goal) => goal.id), [s.goal?.id]);
});

test("a long objective is cut, and absent data is absent", async (t) => {
	const h = await start("x".repeat(20_000));
	t.after(h.cleanup);
	const s = await h.snapshot();
	assert.equal(s.goal?.objective.length, 12_000);
	assert.ok(s.goal?.objective.endsWith("…"));
	assert.equal("budget" in (s.goal ?? {}), false);
	assert.equal("auditorProgress" in s, false);
});

test("a session with no goal answers right after start", async (t) => {
	const cwd = mkdtempSync(path.join(tmpdir(), "goal-rpc-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	const bus = eventBus();
	const h = createExtensionHarness({ cwd, sessionEntries: [], sessionId: "rpc-session", pi: { events: bus } });
	await h.sessionStart();
	const reply = await new Promise<GoalRpcReply>((resolve) => {
		bus.on(`${GOAL_RPC_REPLY_PREFIX}a`, (value) => resolve(value as GoalRpcReply));
		bus.emit(GOAL_RPC_REQUEST, { v: 1, requestId: "a", sessionId: "rpc-session", method: "snapshot" });
	});
	const s = reply.data as GoalRpcSnapshot;
	assert.deepEqual([reply.ok, s.focused, s.goal, s.openGoals, s.auditor.reason], [true, false, null, [], "no focused goal"]);
});

test("requests that are wrong are refused with a code", async (t) => {
	const h = await start();
	t.after(h.cleanup);
	assert.equal((await h.call({ sessionId: "someone-else", method: "snapshot" })).error?.code, "session_mismatch");
	assert.equal((await h.call({ method: "delete_everything" })).error?.code, "unknown_method");
	assert.equal((await h.call({ v: 2, method: "snapshot" })).error?.code, "invalid_request");
	assert.equal((await h.action("clear")).error?.code, "unknown_action");
	assert.equal((await h.action("task.reopen", { taskId: "t1" })).error?.code, "unknown_action", "a complete task stays complete");
});

test("pause and resume run the real commands and return the new snapshot", async (t) => {
	const h = await start();
	t.after(h.cleanup);
	const paused = await h.action("pause");
	assert.equal(paused.ok, true, JSON.stringify(paused.error));
	assert.equal((paused.data as { snapshot: GoalRpcSnapshot }).snapshot.goal?.status.code, "paused");
	await h.action("resume");
	h.core.scheduler.shutdown();
	assert.notEqual((await h.snapshot()).goal?.status.code, "paused");
});

test("the auditor is set to the state asked for, not toggled", async (t) => {
	const h = await start();
	t.after(h.cleanup);
	for (const [name, mode] of [["auditor.off", "off"], ["auditor.off", "off"], ["auditor.on", "on"], ["auditor.on", "on"]] as const) {
		assert.equal((await h.action(name)).ok, true);
		assert.equal((await h.snapshot()).auditor.mode, mode, name);
	}
});

test("task.complete applies the update_goal_task rules", async (t) => {
	const h = await start();
	t.after(h.cleanup);
	assert.equal((await h.action("task.complete", { taskId: "t1", evidence: "ok" })).error?.code, "rejected", "open subtask");
	assert.equal((await h.action("task.complete", { taskId: "nope" })).error?.code, "rejected");
	assert.equal((await h.action("task.complete", { taskId: "bad id!" })).error?.code, "invalid_request");
	const done = await h.action("task.complete", { taskId: "t1.1" });
	assert.equal(done.ok, true, JSON.stringify(done.error));
	assert.equal((await h.action("task.complete", { taskId: "t1.1" })).error?.code, "rejected", "already complete");
	assert.equal((await h.action("task.complete", { taskId: "t1" })).error?.code, "rejected", "contract needs evidence");
	assert.equal((await h.action("task.complete", { taskId: "t1", evidence: "npm test passes" })).ok, true);
	const s = await h.snapshot();
	assert.deepEqual(s.goal?.taskTree.map((node) => node.status), ["complete", "complete", "pending"]);
	assert.equal(s.goal?.taskTree[0]?.evidence, "npm test passes");
	await h.action("pause");
	assert.equal((await h.action("task.complete", { taskId: "t2" })).error?.code, "not_active");
});

test("focus only accepts a goal open in this session", async (t) => {
	const h = await start();
	t.after(h.cleanup);
	assert.equal((await h.action("focus", { goalId: "missing" })).error?.code, "not_found");
});

test("any goal command runs by its id, and a made-up one is refused", async (t) => {
	const h = await start();
	t.after(h.cleanup);
	assert.equal((await h.action("command", { id: "goal-pause" })).ok, true);
	assert.equal((await h.snapshot()).goal?.status.code, "paused");
	assert.equal((await h.action("command", { id: "goal-resume" })).ok, true);
	assert.equal((await h.action("command", { id: "rm-rf" })).error?.code, "not_found");
	assert.equal((await h.action("command", {})).error?.code, "not_found");
	for (const id of ["goal-list", "goal-status", "goal-refresh"]) assert.equal((await h.action("command", { id })).ok, true, id);
});

test("settings can be read and changed with the same rules as the settings menu", async (t) => {
	const h = await start();
	t.after(h.cleanup);
	const read = async () => (await h.call({ method: "settings" })).data as { effective: Record<string, unknown>; project: Record<string, unknown> };
	assert.equal((await read()).effective.disableTasks, false);
	assert.equal((await h.action("settings.set", { scope: "project", path: ["disableTasks"], value: true })).ok, true);
	const after = await read();
	assert.equal(after.effective.disableTasks, true);
	assert.equal(after.project.disableTasks, true);
	assert.equal((await h.snapshot()).tasksEnabled, false, "the tool list follows the setting");
	assert.equal((await h.action("settings.unset", { scope: "project", path: ["disableTasks"] })).ok, true);
	assert.equal((await read()).effective.disableTasks, false);
	assert.equal((await h.action("settings.set", { scope: "project", path: ["disableTasks"], value: "yes" })).error?.code, "rejected", "a bad value is refused");
	assert.equal((await h.action("settings.set", { scope: "everywhere", path: ["disableTasks"], value: true })).error?.code, "invalid_request");
	assert.equal((await h.action("settings.set", { scope: "project", path: ["disableTasks"] })).error?.code, "invalid_request");
});

test("after a reload only the new session answers: a request gets one reply (the old extension left the bus)", async (t) => {
	const cwd = mkdtempSync(path.join(tmpdir(), "goal-rpc-reload-"));
	t.after(() => rmSync(cwd, { recursive: true, force: true }));
	// Pi keeps one event bus when it reloads extensions, so the old extension's listener would stay behind.
	const bus = eventBus();
	const before = createExtensionHarness({ cwd, sessionEntries: [], sessionId: "rpc-session", pi: { events: bus } });
	await before.sessionStart();
	const replies: GoalRpcReply[] = [];
	const ask = async () => {
		replies.length = 0;
		const requestId = `rpc-${Math.random().toString(16).slice(2)}`;
		const off = bus.on(`${GOAL_RPC_REPLY_PREFIX}${requestId}`, (value) => { replies.push(value as GoalRpcReply); });
		bus.emit(GOAL_RPC_REQUEST, { v: 1, requestId, sessionId: "rpc-session", method: "snapshot" });
		await new Promise((resolve) => setTimeout(resolve, 100));
		off();
	};
	await ask();
	assert.equal(replies.length, 1);
	assert.equal(replies[0]!.ok, true);

	await before.emit("session_shutdown", { reason: "reload" });
	await ask();
	assert.equal(replies.length, 0, "a session that has ended does not answer");

	const after = createExtensionHarness({ cwd, sessionEntries: [], sessionId: "rpc-session", pi: { events: bus } });
	await after.sessionStart("reload");
	await ask();
	assert.equal(replies.length, 1, "one reply, not one per extension that ever loaded");
	assert.equal(replies[0]!.ok, true);

	await after.sessionStart("reload"); // a second start in the same extension must not stack listeners either
	await ask();
	assert.equal(replies.length, 1);
});

test("every command the extension registers can be run over RPC, and nothing else", async (t) => {
	const h = await start();
	t.after(h.cleanup);
	const registered = [...h.commands.keys()];
	assert.ok(registered.length >= 10);
	for (const id of registered) {
		const reply = await h.action("command", { id, args: id === "goal-direct" || id === "sisyphus-direct" || id === "goal" || id === "sisyphus" ? "" : undefined });
		assert.notEqual(reply.error?.code, "not_found", `${id} is not reachable over RPC`);
	}
	assert.equal((await h.action("command", { id: "goal-nope" })).error?.code, "not_found");
});
