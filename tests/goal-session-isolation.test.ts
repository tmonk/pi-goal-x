/** Two pi sessions, one shared goal pool: what leaked between them. */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { createGoal, goalFocusDetails, type GoalRecord } from "../extensions/goal-record.ts";
import { FOCUS_ENTRY, STATE_ENTRY } from "../extensions/goal-startup.ts";
import { invalidateGoalSettingsCache } from "../extensions/settings/files.ts";
import { invalidateGoalPoolCache, writeActiveGoalFile } from "../extensions/storage/goal-files.ts";
import type { GoalServiceContext } from "../extensions/goal-service-types.ts";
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
