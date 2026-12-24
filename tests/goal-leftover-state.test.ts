/**
 * State left over from earlier work must not stop the next turn. #219: a tweak
 * draft restored with the session held every continuation back while the goal
 * showed as running. Covers resume across a restart, focus changes, aborts and
 * the ledger the extension writes.
 */
import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { createExtensionHarness } from "./support/extension-harness.ts";
import { hasActiveDraft } from "../extensions/goal-drafting.ts";
import { removeDir, tempDir } from "./support/fs.ts";
import { readGoalLedger } from "../extensions/goal-ledger.ts";

type Entry = { type: "custom"; customType: string; data: unknown };

/** A paused goal with, optionally, a tweak draft left open. Returns the session entries to restore from. */
async function previousSession(cwd: string, withDraft: boolean): Promise<Entry[]> {
	const old = createExtensionHarness({ cwd, hasUI: true, sessionId: "old", custom: "dialog" });
	await old.sessionStart();
	await old.runCommand("goal-direct", "Ship the report");
	await old.runCommand("goal-pause");
	if (withDraft) await old.runCommand("goal-tweak", "Narrow the scope");
	assert.equal(hasActiveDraft(old.core), withDraft);
	return old.entries;
}

/** The same project in a new session, restored from the old session's entries. */
async function restoredSession(cwd: string, entries: Entry[], confirmResume: boolean) {
	// pi resume keeps the session id; a new id is a fork, and a fork does not inherit a goal.
	const h = createExtensionHarness({ cwd, hasUI: true, mode: "tui", sessionId: "old", sessionEntries: () => entries, ui: { confirm: async () => confirmResume } });
	await h.sessionStart("resume");
	return h;
}

for (const withDraft of [false, true]) {
	const label = withDraft ? "with a tweak draft still open" : "with no draft";

	test(`/goal-resume sends the next turn, ${label}`, async () => {
		const cwd = tempDir("goal-resume-paths-");
		mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
		try {
			const h = await restoredSession(cwd, await previousSession(cwd, withDraft), false);
			assert.equal(h.core.state.goal?.status, "paused", "declining the prompt keeps it paused");
			assert.equal(hasActiveDraft(h.core), withDraft, "the draft came back with the session");
			await h.runCommand("goal-resume");
			assert.equal(h.core.state.goal?.status, "active");
			assert.equal(hasActiveDraft(h.core), false);
			assert.equal(h.core.runtime.continuationPendingFor(h.core.state.goal!.id), true);
		} finally {
			removeDir(cwd);
		}
	});

	test(`confirming "Resume paused goal?" sends the next turn, ${label}`, async () => {
		const cwd = tempDir("goal-resume-paths-");
		mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
		try {
			const h = await restoredSession(cwd, await previousSession(cwd, withDraft), true);
			assert.equal(h.core.state.goal?.status, "active");
			assert.equal(hasActiveDraft(h.core), false);
			assert.equal(h.core.runtime.continuationPendingFor(h.core.state.goal!.id), true);
		} finally {
			removeDir(cwd);
		}
	});
}

test(`declining "Resume paused goal?" leaves the goal paused and the draft open`, async () => {
	const cwd = tempDir("goal-resume-paths-");
	mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
	try {
		const h = await restoredSession(cwd, await previousSession(cwd, true), false);
		assert.equal(h.core.state.goal?.status, "paused");
		assert.equal(hasActiveDraft(h.core), true, "nothing was resumed, so the draft stays");
		assert.equal(h.core.runtime.continuationPendingFor(h.core.state.goal!.id), false);
	} finally {
		removeDir(cwd);
	}
});

// A tweak draft is about one goal. Moving focus must end it, or it holds back the continuation of the goal now focused.
async function twoOpenGoals(cwd: string, t: { mock: { timers: { tick(ms: number): void } } }) {
	let pick = "";
	const h = createExtensionHarness({ cwd, hasUI: true, sessionId: "s", custom: "dialog", ui: { select: async (_title: string, options: string[]) => options.find(o => o.includes(pick)) ?? options[0] } });
	await h.sessionStart();
	await h.runCommand("goal-direct", "Goal A");
	await h.runCommand("goal-unfocus");
	await h.runCommand("goal-direct", "Goal B");
	t.mock.timers.tick(50);
	return { h, focus: async (name: string) => { pick = name; await h.runCommand("goal-focus"); t.mock.timers.tick(50); } };
}

test("focusing another goal ends a tweak draft about the first one", async t => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const cwd = tempDir("goal-resume-paths-");
	mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
	try {
		const { h, focus } = await twoOpenGoals(cwd, t);
		await h.runCommand("goal-tweak", "Narrow B");
		assert.equal(hasActiveDraft(h.core), true);
		await focus("Goal A");
		assert.equal(h.core.state.goal?.objective, "Goal A");
		assert.equal(hasActiveDraft(h.core), false, "the draft was about B, so it would only hold A back");
	} finally {
		removeDir(cwd);
	}
});

test("a tweak draft survives focusing the same goal, and ends when another goal is focused after an unfocus", async t => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const cwd = tempDir("goal-resume-paths-");
	mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
	try {
		const { h, focus } = await twoOpenGoals(cwd, t);
		await h.runCommand("goal-tweak", "Narrow B");
		await focus("Goal B");
		assert.equal(hasActiveDraft(h.core), true, "same goal, same draft");
		await h.runCommand("goal-unfocus");
		assert.equal(hasActiveDraft(h.core), true, "unfocus keeps it: the agent is told the goal changed if it proposes");
		await focus("Goal A");
		assert.equal(hasActiveDraft(h.core), false);
	} finally {
		removeDir(cwd);
	}
});

test("a goal paused by a user abort sends its next turn on /goal-resume", async t => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const cwd = tempDir("goal-resume-paths-");
	mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
	try {
		const h = createExtensionHarness({ cwd, hasUI: true, sessionId: "s" });
		await h.sessionStart();
		await h.runCommand("goal-direct", "Ship the report");
		t.mock.timers.tick(50);
		const abort = new AbortController();
		abort.abort();
		const ctx = h.createContext({ ctx: { signal: abort.signal } });
		await h.emit("agent_start", {}, ctx);
		await h.emit("turn_end", { message: { role: "assistant", content: [], stopReason: "aborted", usage: { input: 1, output: 1 } } }, ctx);
		await h.emit("agent_end", { messages: [] }, ctx);
		await h.emit("agent_settled", {}, ctx);
		assert.equal(h.core.state.goal?.status, "paused", "the abort paused the goal");
		const before = h.sentMessages.length;
		await h.runCommand("goal-resume");
		t.mock.timers.tick(50);
		assert.equal(h.core.state.goal?.status, "active");
		assert.equal(h.sentMessages.length - before, 1);
	} finally {
		removeDir(cwd);
	}
});

// The ledger drops any event its reader does not know, without a trace. #221 pointed at this:
// an event type missing from the reader's table is written and then lost on replay.
test("everything the extension writes during a normal session reads back from the ledger", async t => {
	t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
	const cwd = tempDir("goal-resume-paths-");
	mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
	try {
		const h = createExtensionHarness({ cwd, hasUI: true, sessionId: "s" });
		await h.sessionStart();
		await h.runCommand("goal-direct", "Ship the report");
		const turn = (input: number, cacheRead: number) => h.emit("turn_end", { message: { role: "assistant", content: [], usage: { input, cacheRead, cacheWrite: 0, output: 5 } } });
		await turn(500, 9500);
		await turn(10000, 0);
		await turn(10000, 0);
		await h.runCommand("goal-pause");
		await h.runCommand("goal-resume");
		await h.runCommand("goal-unfocus");
		const ledger = readGoalLedger({ cwd });
		assert.equal(ledger.malformed, 0, "no event was dropped as malformed");
		const types = new Set(ledger.events.map(e => e.type));
		for (const type of ["goal_created", "goal_cache_warning", "goal_paused", "goal_resumed"]) assert.ok(types.has(type as never), `${type} was written and read back`);
	} finally {
		removeDir(cwd);
	}
});
