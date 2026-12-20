import assert from "node:assert/strict";
import test from "node:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import {
	createGoal,
	goalFocusDetails,
	type GoalRecord,
	type GoalStateEntry,
} from "../extensions/goal-record.ts";
import { createExtensionHarness } from "./support/extension-harness.ts";
import { writeProjectSettings } from "./support/settings.ts";
import { tempDir } from "./support/fs.ts";

const FIXTURE_GOAL = readFileSync(
	new URL("./fixtures/goals/active_goal_fixture.md", import.meta.url),
	"utf8",
);

function fixtureCwd(): { cwd: string; goal: GoalRecord } {
	const cwd = tempDir("goal-compaction-abort-");
	mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
	writeFileSync(path.join(cwd, ".pi", "goals", "active_goal_fixture.md"), FIXTURE_GOAL);
	const parsed = createGoal(
		{ objective: "Golden fixture goal objective", autoContinue: true, sisyphus: false },
		Date.UTC(2026, 7, 3, 9, 0, 0),
	);
	return { cwd, goal: { ...parsed, id: "golden_fixture_goal" } };
}

function sessionEntriesFor(goal: GoalRecord) {
	const stateEntry: GoalStateEntry = {
		version: 3,
		goal: {
			...goal,
			activePath: ".pi/goals/active_goal_fixture.md",
			usage: { tokensUsed: 0, activeSeconds: 0 },
			taskList: undefined,
			verificationContract: undefined,
		},
	};
	return [
		{ type: "custom", customType: "pi-goal-focus", data: goalFocusDetails(goal.id, "created") },
		{ type: "custom", customType: "pi-goal-state", data: stateEntry },
	];
}

function createHarness(cwd: string, goal: GoalRecord) {
	return createExtensionHarness({
		cwd,
		sessionEntries: sessionEntriesFor(goal),
		isIdle: () => false,
		hasPendingMessages: () => true,
		systemPrompt: "",
	});
}

type Harness = ReturnType<typeof createHarness>;

function idleCtx(ctx: ExtensionContext): ExtensionContext {
	return { ...ctx, isIdle: () => true, hasPendingMessages: () => false } as unknown as ExtensionContext;
}

/** The context Pi gives a run it aborted: Escape, and a run cut short to compact, look alike. */
function abortedCtx(h: Harness): ExtensionContext {
	return { ...idleCtx(h.ctx), signal: { aborted: true } } as unknown as ExtensionContext;
}

const abortedMessage = { role: "assistant", stopReason: "aborted", usage: { input: 0, output: 0 } };

async function startRun(h: Harness) {
	await h.sessionStart();
	// An armed scheduler is what a real resumed goal carries; the fixture starts without one.
	assert.ok(h.core.scheduler.resume(idleCtx(h.ctx)), "the fixture goal arms a scheduler");
	await h.emit("before_agent_start", {
		systemPrompt: "base",
		prompt: "user typed: continue",
		systemPromptOptions: {},
	}, idleCtx(h.ctx));
}

function paused(h: Harness): boolean {
	return h.notices.some((n) => /Goal paused/.test(n.message));
}

test("a run Pi aborted to compact keeps the goal active, unstamped by any person", async () => {
	const { cwd, goal } = fixtureCwd();
	writeProjectSettings(cwd, { maxAutonomousRuns: 100 });
	const h = createHarness(cwd, goal);
			await startRun(h);
		await h.emit("session_before_compact", { reason: "threshold", willRetry: true }, idleCtx(h.ctx));
		await h.emit("session_compact", { reason: "threshold", willRetry: true, fromExtension: false }, idleCtx(h.ctx));
		await h.emit("message_end", { message: abortedMessage }, abortedCtx(h));
		await h.emit("turn_end", { message: abortedMessage }, abortedCtx(h));
		await h.emit("agent_end", { messages: [abortedMessage] }, abortedCtx(h));
		await h.emit("agent_settled", { aborted: true }, abortedCtx(h));

		assert.equal(paused(h), false, "a compaction abort must not report a goal pause");
		assert.equal(h.core.state.goal?.status, "active", "the goal stays active across a compaction abort");
		assert.equal(h.core.state.goal?.stopReason, undefined, 'the goal must not record stopReason "user" for a mechanical abort');
		assert.equal(h.core.state.goal?.autoContinue, true, "auto-continue survives the compaction abort");
		assert.ok(h.core.scheduler.claim(idleCtx(h.ctx)), "a continuation is armed so the goal keeps moving");
});

test("the same abort with no compaction in flight stays a user pause", async () => {
	const { cwd, goal } = fixtureCwd();
	writeProjectSettings(cwd, { maxAutonomousRuns: 100 });
	const h = createHarness(cwd, goal);
			await startRun(h);
		await h.emit("agent_end", { messages: [abortedMessage] }, abortedCtx(h));
		await h.emit("agent_settled", { aborted: true }, abortedCtx(h));

		assert.match(h.notices.at(-1)?.message ?? "", /Goal paused\./, "Escape must keep pausing the goal");
		assert.equal(h.core.state.goal?.status, "paused");
		assert.equal(h.core.state.goal?.stopReason, "user", "a real abort keeps stopReason user");
});

test("the compaction latch clears at settle, so a later Escape still pauses", async () => {
	const { cwd, goal } = fixtureCwd();
	writeProjectSettings(cwd, { maxAutonomousRuns: 100 });
	const h = createHarness(cwd, goal);
			await startRun(h);
		await h.emit("session_before_compact", { reason: "threshold", willRetry: true }, idleCtx(h.ctx));
		await h.emit("session_compact", { reason: "threshold", willRetry: false, fromExtension: false }, idleCtx(h.ctx));
		await h.emit("agent_end", { messages: [abortedMessage] }, abortedCtx(h));
		await h.emit("agent_settled", { aborted: true }, abortedCtx(h));
		assert.equal(h.core.state.goal?.status, "active", "the compaction run settles without a pause");

		await h.emit("before_agent_start", {
			systemPrompt: "base",
			prompt: "user typed: continue",
			systemPromptOptions: {},
		}, idleCtx(h.ctx));
		await h.emit("agent_end", { messages: [abortedMessage] }, abortedCtx(h));
		await h.emit("agent_settled", { aborted: true }, abortedCtx(h));

		assert.equal(h.core.state.goal?.status, "paused", "an abort in a later run is the person, not the compaction");
		assert.equal(h.core.state.goal?.stopReason, "user");
});

test("a settled abort in a compaction run reschedules instead of pausing", async () => {
	const { cwd, goal } = fixtureCwd();
	writeProjectSettings(cwd, { maxAutonomousRuns: 100 });
	const h = createHarness(cwd, goal);
			await startRun(h);
		await h.emit("session_before_compact", { reason: "overflow", willRetry: true }, idleCtx(h.ctx));
		await h.emit("agent_settled", { aborted: true }, abortedCtx(h));

		assert.equal(paused(h), false, "the settle handler must not pause a compaction abort");
		assert.equal(h.core.state.goal?.status, "active");
		assert.ok(h.core.scheduler.claim(idleCtx(h.ctx)), "the settled path re-arms the continuation");
});
