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
import { invalidateGoalPoolCache, parseGoalFile, readActiveGoalPool, writeActiveGoalFile } from "../extensions/storage/goal-files.ts";
import { removeDir, tempDir } from "./support/fs.ts";

function newGoal(cwd: string, objective: string) {
	return writeActiveGoalFile({ cwd }, createGoal({ objective, autoContinue: true, sisyphus: false }));
}

/** What a new process sees: nothing cached in memory. */
function coldRead(cwd: string) {
	invalidateGoalPoolCache();
	return readActiveGoalPool({ cwd });
}

test("an objective with its own \"## Progress\" heading survives a save and a reload", () => {
	const cwd = tempDir("goal-outside-");
	try {
		const objective = "Ship the report.\n\n## Progress\nTrack it in docs/progress.md.\n\n## Success criteria\n- never push to main";
		const goal = newGoal(cwd, objective);
		assert.equal(parseGoalFile(path.join(cwd, goal.activePath!))?.objective, objective);
	} finally { removeDir(cwd); }
});

for (const how of ["edited in place", "replaced by another file"]) test(`a new process sees a goal file ${how}, also after another goal is saved`, () => {
	const cwd = tempDir("goal-outside-");
	try {
		coldRead(cwd);
		const edited = newGoal(cwd, "OLD objective");
		const other = newGoal(cwd, "Another goal");
		coldRead(cwd); // leaves the pool snapshot
		const file = path.join(cwd, edited.activePath!);
		const text = fs.readFileSync(file, "utf8").replaceAll("OLD objective", "NEW objective, by hand");
		if (how === "edited in place") fs.writeFileSync(file, text);
		else {
			fs.writeFileSync(`${file}.copy`, text);
			fs.renameSync(`${file}.copy`, file);
		}

		// The write to the other goal updates the snapshot and must not vouch for the edited file.
		writeActiveGoalFile({ cwd }, other);
		assert.equal(coldRead(cwd).get(edited.id)?.objective, "NEW objective, by hand");
	} finally { invalidateGoalPoolCache(); removeDir(cwd); }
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
