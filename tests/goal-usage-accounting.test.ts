/**
 * Every request the goal causes is counted in its token usage (#203): the turn
 * that completes or pauses the goal, the completion audit, and the Oracle.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync } from "node:fs";
import path from "node:path";
import { stabilizationHarness } from "./support/stabilization-utils.ts";
import { parseGoalFile } from "../extensions/storage/goal-files.ts";

const turn = (tokens: number) => ({ message: { role: "assistant", stopReason: "stop", usage: { input: tokens, output: 0 } } });
const approved = (tokens?: number) => async () => ({ approved: true, disapproved: false, output: "Checked. <approved/>", model: "fixture", tokens });
const rejected = (tokens?: number) => async () => ({ approved: false, disapproved: true, output: "Missing proof. <disapproved/>", model: "fixture", tokens });

test("the turn that completes the goal is still counted", async () => {
	const h = stabilizationHarness(approved());
	try {
		await h.start();
		await h.event("turn_start");
		await h.event("turn_end", turn(100));
		await h.event("turn_start");
		await h.call("update_goal", { status: "complete" });
		assert.equal(h.core.state.goal?.status, "complete");
		await h.event("tool_execution_end");
		await h.event("turn_end", turn(874));
		const dir = path.join(h.cwd, ".pi/goals/archived");
		const [file] = readdirSync(dir);
		assert.ok(file, "the goal was archived");
		assert.equal(parseGoalFile(path.join(dir, file))?.usage.tokensUsed, 974);
	} finally { await h.cleanup(); }
});

test("a later turn on a paused goal is not billed to it", async () => {
	const h = stabilizationHarness(approved());
	try {
		await h.start();
		await h.event("turn_start");
		await h.event("turn_end", turn(50));
		h.core.pauseActiveGoal(h.ctx);
		await h.event("turn_start"); // an ordinary chat turn
		await h.event("turn_end", turn(500));
		assert.equal(h.core.state.goal?.status, "paused");
		assert.equal(h.core.state.goal?.usage.tokensUsed, 50);
	} finally { await h.cleanup(); }
});

test("the turn that is cut short by a pause is still counted once", async () => {
	const h = stabilizationHarness(approved());
	try {
		await h.start();
		await h.event("turn_start");
		h.core.pauseActiveGoal(h.ctx);
		await h.event("turn_end", turn(70));
		await h.event("turn_end", turn(70));
		assert.equal(h.core.state.goal?.usage.tokensUsed, 70);
	} finally { await h.cleanup(); }
});

for (const [name, auditor, verdict] of [["approved", approved(500), "complete"], ["rejected", rejected(300), "active"]] as const) {
	test(`a ${name} audit adds its tokens to the goal`, async () => {
		const h = stabilizationHarness(auditor);
		try {
			await h.start();
			await h.event("turn_start");
			await h.call("update_goal", { status: "complete" });
			assert.equal(h.core.state.goal?.status, verdict);
			assert.equal(h.core.state.goal?.usage.tokensUsed, name === "approved" ? 500 : 300);
		} finally { await h.cleanup(); }
	});
}

test("a second audit adds to the first, and an audit that reports no tokens adds nothing", async () => {
	let spent: number | undefined = 200;
	const h = stabilizationHarness(async () => ({ approved: false, disapproved: true, output: "No. <disapproved/>", model: "fixture", tokens: spent }));
	try {
		await h.start();
		await h.event("turn_start");
		await h.call("update_goal", { status: "complete" });
		await h.call("update_goal", { status: "complete" });
		assert.equal(h.core.state.goal?.usage.tokensUsed, 400);
		spent = undefined;
		await h.call("update_goal", { status: "complete" });
		assert.equal(h.core.state.goal?.usage.tokensUsed, 400);
	} finally { await h.cleanup(); }
});
