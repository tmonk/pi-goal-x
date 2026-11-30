/**
 * Host-agnostic goal RPC (goal-rpc.ts): the snapshot a non-TUI host renders and
 * the action whitelist it may call. Fake host only; every goal path and settings
 * file is a per-test temporary directory, so no user state is read or written.
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";
import { createExtensionHarness } from "./support/extension-harness.ts";
import {
	GOAL_RPC_REQUEST,
	GOAL_RPC_REPLY_PREFIX,
	type GoalRpcReply,
	type GoalRpcSnapshot,
} from "../extensions/goal-rpc.ts";

function eventBus() {
	const listeners = new Map<string, Set<(value: unknown) => void>>();
	return {
		on(channel: string, handler: (value: unknown) => void) {
			const set = listeners.get(channel) ?? new Set();
			set.add(handler);
			listeners.set(channel, set);
			return () => { set.delete(handler); };
		},
		emit(channel: string, value: unknown) {
			for (const handler of [...(listeners.get(channel) ?? [])]) handler(value);
		},
	};
}

const tasks = {
	blockCompletion: false,
	proposedAt: new Date(0).toISOString(),
	tasks: [
		{
			id: "t1",
			title: "Write the panel contract",
			status: "pending",
			verificationContract: "npm test must pass",
			subtasks: [{ id: "t1.1", title: "Draft the schema", status: "pending" }],
		},
		{ id: "t2", title: "Wire the host", status: "pending" },
	],
};

function session() {
	const cwd = mkdtempSync(path.join(tmpdir(), "goal-rpc-"));
	const bus = eventBus();
	const harness = createExtensionHarness({ cwd, sessionEntries: [], sessionId: "rpc-session", pi: { events: bus } });
	return { ...harness, cwd, bus, cleanup: () => rmSync(cwd, { recursive: true, force: true }) };
}

async function startSeeded() {
	const h = session();
	await h.sessionStart();
	h.core.lifecycle.create(
		{ objective: "Ship the web goal panel", autoContinue: false, sisyphus: false, taskList: tasks as never },
		h.ctx,
		false,
		"All tests pass",
	);
	h.core.updateUI(h.ctx);
	h.core.scheduler.shutdown();
	h.core.runtime.clearContinuationState();
	return h;
}

function call(bus: { on: (channel: string, handler: (value: unknown) => void) => () => void; emit: (channel: string, value: unknown) => void }, request: Record<string, unknown>): Promise<GoalRpcReply> {
	const requestId = `rpc-${Math.random().toString(16).slice(2)}`;
	return new Promise((resolve) => {
		const off = bus.on(`${GOAL_RPC_REPLY_PREFIX}${requestId}`, (value) => { off(); resolve(value as GoalRpcReply); });
		bus.emit(GOAL_RPC_REQUEST, { v: 1, requestId, ...request });
	});
}

test("snapshot exposes the same dashboard data the TUI renders", async (t) => {
	const h = await startSeeded();
	t.after(h.cleanup);
	const reply = await call(h.bus, { sessionId: "rpc-session", method: "snapshot" });
	assert.equal(reply.ok, true, JSON.stringify(reply.error));
	const snapshot = reply.data as GoalRpcSnapshot;
	assert.equal(snapshot.v, 1);
	assert.equal(snapshot.sessionId, "rpc-session");
	assert.equal(snapshot.focused, true);
	assert.ok(snapshot.goal, "focused goal must be included");
	assert.equal(snapshot.goal?.title, "Ship the web goal panel");
	assert.equal(snapshot.goal?.taskProgress?.total, 2);
	assert.equal(snapshot.goal?.taskProgress?.completed, 0);
	assert.deepEqual(snapshot.goal?.taskTree.map((node) => [node.id, node.status, node.depth]), [
		["t1", "pending", 0],
		["t1.1", "pending", 1],
		["t2", "pending", 0],
	]);
	assert.equal(snapshot.goal?.goalVerificationContract, "All tests pass");
	assert.equal(snapshot.goal?.taskTree[0]?.verificationContract, "npm test must pass");
	assert.equal(snapshot.auditor.mode, "inherit");
	assert.equal(snapshot.tasksEnabled, true);
	assert.equal(snapshot.expanded, false);
	assert.deepEqual(snapshot.openGoals.map((goal) => goal.id), [snapshot.goal?.id]);
	assert.equal(snapshot.otherOpenGoals, 0);
});

test("another session's id is rejected instead of served", async (t) => {
	const h = await startSeeded();
	t.after(h.cleanup);
	const reply = await call(h.bus, { sessionId: "someone-else", method: "snapshot" });
	assert.equal(reply.ok, false);
	assert.equal(reply.error?.code, "session_mismatch");
});

test("unknown methods and unknown actions are refused", async (t) => {
	const h = await startSeeded();
	t.after(h.cleanup);
	const unknownMethod = await call(h.bus, { sessionId: "rpc-session", method: "delete_everything" });
	assert.equal(unknownMethod.error?.code, "unknown_method");
	const unknownAction = await call(h.bus, { sessionId: "rpc-session", method: "action", params: { name: "clear" } });
	assert.equal(unknownAction.error?.code, "unknown_action");
});

test("task completion requires contract evidence and updates the snapshot", async (t) => {
	const h = await startSeeded();
	t.after(h.cleanup);
	const missing = await call(h.bus, { sessionId: "rpc-session", method: "action", params: { name: "task.complete", taskId: "t1" } });
	assert.equal(missing.ok, false);
	assert.equal(missing.error?.code, "evidence_required");

	const blocked = await call(h.bus, { sessionId: "rpc-session", method: "action", params: { name: "task.complete", taskId: "t1", evidence: "tests pass" } });
	assert.equal(blocked.ok, false, "a parent task with open subtasks must not complete");

	const done = await call(h.bus, { sessionId: "rpc-session", method: "action", params: { name: "task.complete", taskId: "t1.1", evidence: "schema drafted" } });
	assert.equal(done.ok, true, JSON.stringify(done.error));

	const reply = await call(h.bus, { sessionId: "rpc-session", method: "snapshot" });
	const snapshot = reply.data as GoalRpcSnapshot;
	assert.equal(snapshot.goal?.taskTree.find((node) => node.id === "t1.1")?.status, "complete");
	assert.equal(snapshot.goal?.taskTree.find((node) => node.id === "t1.1")?.evidence, "schema drafted");
});

test("reopening a complete task requires it to be complete", async (t) => {
	const h = await startSeeded();
	t.after(h.cleanup);
	const reply = await call(h.bus, { sessionId: "rpc-session", method: "action", params: { name: "task.reopen", taskId: "t2" } });
	assert.equal(reply.ok, false);
	assert.equal(reply.error?.code, "not_complete");
});

test("pausing through the RPC uses the real command path", async (t) => {
	const h = await startSeeded();
	t.after(h.cleanup);
	const reply = await call(h.bus, { sessionId: "rpc-session", method: "action", params: { name: "pause" } });
	assert.equal(reply.ok, true, JSON.stringify(reply.error));
	const snapshot = (await call(h.bus, { sessionId: "rpc-session", method: "snapshot" })).data as GoalRpcSnapshot;
	assert.equal(snapshot.goal?.status.code, "paused");
});

test("a session with no goal answers a snapshot right after start", async (t) => {
	const h = session();
	t.after(h.cleanup);
	await h.sessionStart();
	// The host may ask before the async session loads finish: the context must
	// already be available, and the reply must describe "no focused goal".
	const reply = await call(h.bus, { sessionId: "rpc-session", method: "snapshot" });
	assert.equal(reply.ok, true, JSON.stringify(reply.error));
	const snapshot = reply.data as GoalRpcSnapshot;
	assert.equal(snapshot.focused, false);
	assert.equal(snapshot.goal, null);
	assert.deepEqual(snapshot.openGoals, []);
});
