import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import test from "node:test";
import { appendGoalEvent, goalLedgerPath, goalRuntimeEvents, invalidateGoalLedgerCache, loadLedgerState, type GoalLedgerEvent } from "../extensions/goal-ledger.ts";

const at = new Date().toISOString();
const created = (goalId: string): GoalLedgerEvent => ({ type: "goal_created", goalId, objective: goalId, sisyphus: false, autoContinue: true, at });

test("a checkpoint keeps the events another pi process appended", () => {
	const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "goal-ledger-two-"));
	try {
		const ctx = { cwd };
		invalidateGoalLedgerCache();
		appendGoalEvent(ctx, created("mine"));
		loadLedgerState(ctx);
		// The other process writes to the same ledger.
		fs.appendFileSync(goalLedgerPath(ctx), `${JSON.stringify(created("theirs"))}\n`);
		// Enough appends to save the checkpoint again.
		for (let i = 0; i < 40; i++) appendGoalEvent(ctx, { type: "goal_paused", goalId: "mine", reason: `r${i}`, source: "agent", at });
		invalidateGoalLedgerCache();
		const loaded = loadLedgerState(ctx);
		assert.deepEqual([...loaded.state.goals.keys()].sort(), ["mine", "theirs"]);
		assert.equal(loaded.coveredEvents, 42);
		assert.equal(goalRuntimeEvents(ctx, "theirs").length, 1);
	} finally {
		invalidateGoalLedgerCache();
		fs.rmSync(cwd, { recursive: true, force: true });
	}
});
