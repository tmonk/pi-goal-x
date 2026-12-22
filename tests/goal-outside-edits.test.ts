/**
 * Regressions for goal storage that something else touched: an objective that
 * looks like the file format, hand edits, a symlinked command and a torn
 * ledger line.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import * as fs from "node:fs";
import * as path from "node:path";
import { fileURLToPath } from "node:url";

import { appendGoalEvent, goalLedgerPath, invalidateGoalLedgerCache, readGoalLedger } from "../extensions/goal-ledger.ts";
import { createGoal } from "../extensions/goal-record.ts";
import { invalidateGoalPoolCache, parseGoalFile, writeActiveGoalFile } from "../extensions/storage/goal-files.ts";
import { activeGoalFiles, removeDir, tempDir } from "./support/fs.ts";
import { startFixture } from "./support/extensibility-fixture.ts";

function newGoal(cwd: string, objective: string) {
	return writeActiveGoalFile({ cwd }, createGoal({ objective, autoContinue: true, sisyphus: false }));
}

test("an objective with its own \"## Progress\" heading survives a save and a reload", () => {
	const cwd = tempDir("goal-outside-");
	try {
		const objective = "Ship the report.\n\n## Progress\nTrack it in docs/progress.md.\n\n## Success criteria\n- never push to main";
		const goal = newGoal(cwd, objective);
		assert.equal(parseGoalFile(path.join(cwd, goal.activePath!))?.objective, objective);
	} finally { removeDir(cwd); }
});

for (const how of ["edited in place", "replaced by another file"]) test(`a new session works on a goal file ${how}, not the old text`, async () => {
	const f = await startFixture({});
	try {
		await f.h.handlers.get("session_shutdown")?.({}, f.h.ctx); // the first pi process exits
		const file = path.join(f.cwd, ".pi", "goals", activeGoalFiles(f.cwd)[0]!);
		const text = fs.readFileSync(file, "utf8").replaceAll("Extensibility test", "NEW objective, by hand");
		if (how === "edited in place") fs.writeFileSync(file, text);
		else {
			fs.writeFileSync(`${file}.copy`, text);
			fs.renameSync(`${file}.copy`, file);
		}
		invalidateGoalPoolCache(); // a new process
		await f.h.handlers.get("session_start")?.({ reason: "start" }, f.h.ctx);
		await f.complete();
		assert.match(f.auditorCalls[0]!.goal.objective, /NEW objective, by hand/);
	} finally { f.cleanup(); }
});

test("the recover command runs when invoked through a symlink, as an installed bin is", () => {
	const dir = tempDir("goal-recover-link-");
	try {
		const link = path.join(dir, "pi-goal-x-recover");
		fs.symlinkSync(fileURLToPath(new URL("../scripts/recover-session-checkpoints.mjs", import.meta.url)), link);
		assert.match(execFileSync(process.execPath, [link, "--help"], { encoding: "utf8" }), /Usage: pi-goal-x-recover/);
	} finally { removeDir(dir); }
});

test("a torn ledger line does not swallow the next event", () => {
	const cwd = tempDir("goal-torn-");
	try {
		const at = new Date().toISOString();
		appendGoalEvent({ cwd }, { type: "goal_focused", goalId: "a", reason: "x", at });
		fs.appendFileSync(goalLedgerPath({ cwd }), '{"type":"goal_paused","goalId":"a","rea'); // a crash mid-write
		appendGoalEvent({ cwd }, { type: "goal_created", goalId: "b", objective: "o", sisyphus: false, autoContinue: true, at });
		invalidateGoalLedgerCache();
		const read = readGoalLedger({ cwd });
		assert.deepEqual(read.events.map(event => event.type), ["goal_focused", "goal_created"]);
		assert.equal(read.malformed, 1);
	} finally { invalidateGoalLedgerCache(); removeDir(cwd); }
});

test("a torn ledger line does not swallow a task event, which starts with the goal id", () => {
	const cwd = tempDir("goal-torn-task-");
	try {
		const at = new Date().toISOString();
		appendGoalEvent({ cwd }, { type: "goal_focused", goalId: "a", reason: "x", at });
		fs.appendFileSync(goalLedgerPath({ cwd }), '{"type":"goal_paused","goalId":"a","rea');
		appendGoalEvent({ cwd }, { goalId: "a", taskId: "t1", at, type: "task_complete", evidence: "done" } as any);
		invalidateGoalLedgerCache();
		assert.deepEqual(readGoalLedger({ cwd }).events.map(event => event.type), ["goal_focused", "task_complete"]);
	} finally { invalidateGoalLedgerCache(); removeDir(cwd); }
});
