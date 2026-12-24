/** Two pi sessions, one shared goal pool: what leaked between them. */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import * as fs from "node:fs";
import * as path from "node:path";
import { createGoal, goalFocusDetails, type GoalRecord } from "../extensions/goal-record.ts";
import { FOCUS_ENTRY, STATE_ENTRY } from "../extensions/goal-startup.ts";
import { invalidateGoalSettingsCache } from "../extensions/settings/files.ts";
import { invalidateGoalPoolCache, writeActiveGoalFile } from "../extensions/storage/goal-files.ts";
import type { GoalServiceContext } from "../extensions/goal-service-types.ts";
import { readGoalLedger } from "../extensions/goal-ledger.ts";
import { pausedLedger } from "../extensions/goal-scheduler.ts";
import { createExtensionHarness, type ExtensionHarness } from "./support/extension-harness.ts";
import { tempDir } from "./support/fs.ts";

const OBJECTIVE = "Ship the isolation fix";

/** All sessions share the directory, so they share its `.pi/goals` pool, as two pi sessions in one project do. */
function pool(t: test.TestContext) {
	const dir = fs.realpathSync(tempDir("goal-isolation-"));
	fs.mkdirSync(path.join(dir, ".pi"), { recursive: true });
	t.after(() => {
		fs.rmSync(dir, { recursive: true, force: true });
		invalidateGoalSettingsCache();
		invalidateGoalPoolCache();
	});

	function session(_name: string, sessionId: string, sessionEntries: unknown[] = []): ExtensionHarness {
		invalidateGoalSettingsCache();
		return createExtensionHarness({ cwd: dir, sessionId, sessionEntries });
	}

	return { dir, root: path.join(dir, ".pi", "goals"), session };
}

async function owner(t: test.TestContext) {
	const f = pool(t);
	const a = f.session("owner", "session-a");
	await a.sessionStart();
	a.core.lifecycle.create({ objective: OBJECTIVE, autoContinue: false, sisyphus: false }, a.ctx, false);
	return { f, a, goal: a.core.state.goal as GoalRecord };
}

const serviceCtx = (harness: ExtensionHarness) => harness.ctx as unknown as GoalServiceContext;

test("a forked transcript does not hand a second session the first session's goal", async t => {
	const { f, a, goal } = await owner(t);

	// pi --fork copies the transcript, focus entry included, under a new session id.
	const b = f.session("other", "session-b", [{ type: "custom", customType: FOCUS_ENTRY, data: goalFocusDetails(goal.id, "selected") }]);
	await b.sessionStart();

	assert.equal(b.core.state.focusedGoalId, null, "a session that inherited focus must not take a goal a live session owns");
	assert.equal(a.core.state.focusedGoalId, goal.id, "the owner keeps its focus");
});

test("a legacy pi-goal-state entry does not adopt a goal from the shared pool", async t => {
	const { f, goal } = await owner(t);

	// Builds before focus entries saved the whole goal in the session log.
	const b = f.session("other", "session-b", [{ type: "custom", customType: STATE_ENTRY, data: { goal } }]);
	await b.sessionStart();

	assert.equal(b.core.state.focusedGoalId, null, "a legacy state entry is not a claim on a shared goal");
});

test("a session that does not own the goal cannot focus it or write it", async t => {
	const { f, a, goal } = await owner(t);

	const b = f.session("other", "session-b");
	await b.sessionStart();
	const focused = b.core.focus.setFocus(goal.id, b.ctx, "selected");

	assert.equal(focused, false, "a live owner's goal is not focusable elsewhere");
	assert.match(b.notices.map(notice => notice.message).join("\n"), /session-a/, "the refusal names the owning session");
	assert.equal(b.core.state.focusedGoalId, null);

	// The write boundary refuses on its own, for a focus that predates the claim.
	b.core.state.goalsById.set(goal.id, goal);
	b.core.state.assignFocusedGoalId(goal.id);
	const outcome = b.core.goalService.apply(serviceCtx(b), { mutate: (g) => ({ ...g, objective: "hijacked by session b" }) });

	assert.equal(outcome.ok, false, "the second writer must be refused, not merged");
	assert.match(outcome.ok ? "" : outcome.message, /session-a/, "the refusal names the owning session");
	assert.equal(a.core.state.goal?.objective, OBJECTIVE, "the owner's goal is untouched");
});

test("the owning session mutates its goal unchanged", async t => {
	const { a } = await owner(t);
	const outcome = a.core.goalService.apply(serviceCtx(a), { mutate: (g) => ({ ...g, objective: `${OBJECTIVE}, revised` }) });

	assert.equal(outcome.ok, true, "ownership must not get in the owner's way");
});

test("a session keeps its own focus when its branch is rebuilt", async t => {
	const { f, goal } = await owner(t);

	// context_compact branches off an early node, leaving the focus entry on a sibling.
	const rebranched = f.session("owner-rebranch", "session-a", []);
	await rebranched.sessionStart();

	assert.equal(rebranched.core.state.focusedGoalId, goal.id, "focus is the session's own state and survives a re-branch");
});

test("focus never restores into a different session id", async t => {
	const { f } = await owner(t);

	const other = f.session("other", "session-someone-else", []);
	await other.sessionStart();

	assert.equal(other.core.state.focusedGoalId, null, "one session's focus is not another session's starting point");
});

test("a goal written outside any session has no owner and stays available", async t => {
	const f = pool(t);
	const seed = f.session("seed", "session-seed");
	const goal = writeActiveGoalFile(seed.ctx as unknown as GoalServiceContext, createGoal({ objective: OBJECTIVE, autoContinue: false, sisyphus: false }));
	invalidateGoalPoolCache();

	const a = f.session("owner", "session-a", [{ type: "custom", customType: FOCUS_ENTRY, data: goalFocusDetails(goal.id, "selected") }]);
	await a.sessionStart();

	assert.equal(a.core.state.focusedGoalId, goal.id, "an unclaimed goal is focusable by the first session that picks it");
});

test("every ledger event names the session that recorded it", async () => {
	const cwd = mkdtempSync("/tmp/goal-isolation-ledger-");
	try {
		const h = harness(cwd, "session-a");
		await h.sessionStart();
		await h.callTool("create_goal", { objective: OBJECTIVE });
		await h.callTool("update_goal_task", { task_id: "task-1", status: "complete", evidence: "inspected" });

		const events = readGoalLedger({ cwd } as any).events;
		assert.ok(events.length > 0, "the walk recorded nothing");
		for (const event of events) {
			assert.equal((event as any).session?.id, "session-a", `${event.type} was recorded without naming its session`);
			assert.ok(typeof (event as any).session?.pid === "number", `${event.type} was recorded without a pid`);
		}
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});

test("/goal-sessions and /goal-status say who holds the goal", async () => {
	const cwd = mkdtempSync("/tmp/goal-isolation-view-");
	try {
		const h = harness(cwd, "session-a");
		await h.sessionStart();
		await h.callTool("create_goal", { objective: OBJECTIVE });
		const goalId = h.core.state.goal!.id;

		await h.runCommand("goal-sessions");
		const view = h.notices.at(-1)!.message;
		assert.match(view, new RegExp(goalId), "the sessions view does not name the goal");
		assert.match(view, /session-a/, "the sessions view does not name the holder session");

		await h.runCommand("goal-status", "verbose");
		assert.match(h.notices.at(-1)!.message, /goal owner:.*session-a/, "status does not name the owner");
	} finally {
		rmSync(cwd, { recursive: true, force: true });
	}
});

function harness(cwd: string, sessionId: string) {
	return createExtensionHarness({ cwd, sessionId, hasUI: true });
}


test("a goal that stays paused does not keep writing pause events", () => {
	const base = { id: "g1", status: "paused", pauseReason: "Waiting for a decision", scheduler: { used: 1 } } as unknown as GoalRecord;
	const paused = base;

	assert.deepEqual(pausedLedger(null, paused).map(e => e.type), ["goal_paused"], "the first pause is recorded");
	assert.deepEqual(pausedLedger(paused, paused), [], "a scheduler tick that changes nothing adds nothing");
	const moved = { ...paused, scheduler: { used: 3 } } as unknown as GoalRecord;
	assert.deepEqual(pausedLedger(paused, moved), [], "bookkeeping while paused adds nothing");
	const repaused = { ...paused, pauseReason: "Idle for 20 minutes" } as unknown as GoalRecord;
	assert.equal(pausedLedger(paused, repaused)[0]?.type, "goal_paused", "a new pause reason is a new event");
});

test("a worktree session works on the repository's goals, not a second pool", async () => {
	const repo = mkdtempSync("/tmp/goal-worktree-");
	try {
		const git = (args: string[], cwd: string = repo) => execFileSync("git", args, { cwd, stdio: "pipe" });
		git(["init", "-q"]);
		git(["config", "user.email", "test@example.com"]);
		git(["config", "user.name", "Test"]);
		fs.writeFileSync(path.join(repo, "README.md"), "project\n");
		git(["add", "README.md"]);
		git(["commit", "-qm", "base"]);
		const worktree = path.join(repo, ".worktrees", "agent");
		git(["worktree", "add", "-q", worktree, "-b", "wt/agent"]);

		const primary = harness(repo, "session-primary");
		await primary.sessionStart();
		await primary.callTool("create_goal", { objective: OBJECTIVE });
		const goalId = primary.core.state.goal!.id;

		const inWorktree = harness(worktree, "session-worktree");
		await inWorktree.sessionStart();
		await inWorktree.callTool("set_goal_tasks", { goal_id: goalId, tasks: [{ id: "task-1", title: "Work the same goal from the worktree" }] });

		const poolFiles = fs.readdirSync(path.join(repo, ".pi", "goals"));
		assert.ok(poolFiles.some(f => f.endsWith(`_${goalId}.md`)), `the goal did not stay in the repository pool: ${goalId} not in ${JSON.stringify(poolFiles)}`);
		assert.equal(poolFiles.filter(f => f.startsWith("active_goal_")).length, 1, "the worktree opened a second pool");
		assert.equal(fs.existsSync(path.join(worktree, ".pi", "goals")), false, "the worktree created its own goal folder");
	} finally {
		rmSync(repo, { recursive: true, force: true });
	}
});
