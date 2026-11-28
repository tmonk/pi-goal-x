import test from "node:test";
import assert from "node:assert/strict";
import {stabilizationHarness} from "./support/stabilization-utils.ts";
import {planUpdateGoal} from "../extensions/goal-tool-inputs.ts";
import { mutateSettingsLayer } from "../extensions/settings/mutate.ts";
import { readdirSync } from "node:fs";
import path from "node:path";
import { activeDraft } from "../extensions/goal-drafting.ts";
import { parseGoalFile, writeActiveGoalFile } from "../extensions/storage/goal-files.ts";
import { createExtensionHarness } from "./support/extension-harness.ts";
import { tempDir, removeDir } from "./support/fs.ts";

export const recordedCompletion = {status: "complete", continuation: {kind: "ready"}, reason: "", suggested_action: "", attempted_actions: [], completion_summary: "…"};

test("the exact issue #115 object reaches the registered completion auditor", async () => {
	let called = 0;
	const h = stabilizationHarness(async args => {called++; assert.equal(args.completionSummary, "…"); return {approved: true, output: "Verified. <approved/>"};});
	try {
		await h.start();
		const result = await h.call("update_goal", recordedCompletion);
		assert.equal(result.isError, undefined);
		assert.equal(called, 1);
		assert.equal(h.core.state.goal?.status, "complete");
	} finally {await h.cleanup();}
});

test("structural conflicts preserve a dirty transaction, then a valid repair flushes it", async () => {
	let audited = 0;
	const h = stabilizationHarness(async () => {audited++; return {approved: true, output: "<approved/>"};});
	try {
		await h.start();
		await h.call("set_goal_tasks", {tasks: [{id: "a", title: "Task"}], block_completion: true});
		await h.event("turn_end", {message: {role: "assistant", stopReason: "stop"}});
		await h.event("turn_start");
		await h.call("update_goal_task", {task_id: "a", status: "complete", evidence: "tested"});
		const disk = h.disk(), events = h.ledger(), state = structuredClone(h.core.state.goal);
		const base = [{role: "user", content: "stable history", timestamp: 1}];
		const retained = await h.event("context_with_system", {messages: base});
		for (const params of [{status: "complete", reason: "real blocker"}, {continuation: {kind: "ready"}, completion_summary: "real completion"}, {status: "paused", continuation: {kind: "wait", reason: "external", deadline: "2099-01-01T00:00:00Z"}, reason: "pause"}]) {
			const response = await h.call("update_goal", params);
			assert.equal(response.isError, true);
			assert.equal(response.terminate, false);
			assert.match(response.content[0].text, /reason|completion_summary|continuation/);
			assert.equal(h.disk(), disk);
			assert.deepEqual(h.ledger(), events);
			assert.deepEqual(h.core.state.goal, state);
			assert.equal(h.core.goalService.isTurnBuffered(), true);
			assert.deepEqual(await h.event("context_with_system", {messages: base}), retained);
		}
		assert.equal(audited, 0);
		await h.call("update_goal", recordedCompletion);
		assert.equal(audited, 1);
		assert.equal(h.ledger().filter(e => e.type === "task_complete").length, 1);
	} finally {await h.cleanup();}
});

test("the pure planner accepts only fields belonging to one action and preserves its input", () => {
	const wait = {kind: "wait", reason: "External result", deadline: "2099-01-01T00:00:00Z", polling: {interval_seconds: 30, max_checks: 2}};
	const cases = [
		[{status: "complete", completion_summary: "verified"}, "complete"],
		[{status: "blocked", reason: "third recurrence", attempted_actions: [" ", "checked"]}, "blocked"],
		[{status: "paused", reason: "user requested", suggested_action: "review"}, "paused"],
		[{status: "revise", reason: "Keep tracking just the tests"}, "revise"],
		[{status: "archive", continuation: {kind: "ready"}}, "archive"],
		[{continuation: {kind: "ready"}}, "continuation"],
		[{continuation: wait}, "continuation"],
		] as const;
	for (const [input, action] of cases) {
		const filled = {reason: "", suggested_action: "  ", completion_summary: "", attempted_actions: [], ...input};
		const before = structuredClone(filled);
		const result = planUpdateGoal(filled);
		assert.equal(result.ok && result.plan.action, action);
		assert.deepEqual(filled, before);
	}
	for (const input of [null, [], {}, {reason: " "}, {status: "unknown"}, {status: "complete", reason: 1}, {status: "complete", continuation: {...wait}}, {status: "complete", continuation: {kind: "ready", reason: ""}}, {continuation: {kind: "ready"}, attempted_actions: ["real action"]}, {status: "blocked", reason: "why", completion_summary: "wrong field"}, {status: "paused", reason: "why", attempted_actions: ["wrong field"]}, {continuation: {...wait, polling: {interval_seconds: 0, max_checks: 1}}}]) assert.equal(planUpdateGoal(input).ok, false, JSON.stringify(input));
	for (const input of [{status: "revise"}, {status: "archive", completion_summary: "done"}, {status: "revise", reason: "change", continuation: wait}]) {
		assert.equal(planUpdateGoal(input).ok, false, JSON.stringify(input));
	}
});

for (const strict of [false, true]) test(`filled wait preserves the actual scheduler boundary, strict=${strict}`, async () => {
	const h = stabilizationHarness();
	try {
		await h.start();
		h.core.focus.updateFocused({...h.core.state.goal!, autoContinue: true}, h.ctx);
		mutateSettingsLayer({scope: "project", cwd: h.cwd, mutation: {op: "set", path: ["strictExecutionContract"], value: strict}});
		const result = await h.call("update_goal", {continuation: {kind: "wait", reason: "producer", deadline: "2099-01-01T00:00:00Z"}, reason: " ", attempted_actions: [], suggested_action: "", completion_summary: ""});
		if (strict) {
			assert.equal(result.terminate, true);
			assert.equal(h.core.state.goal?.scheduler?.phase, "waiting");
			assert.equal(h.core.state.goal?.scheduler?.wait?.reason, "producer");
		} else {
			assert.match(result.content[0].text, /strictExecutionContract=true/);
			assert.notEqual(h.core.state.goal?.scheduler?.phase, "waiting");
		}
	} finally {await h.cleanup();}
});

for (const confirm of [true, false]) test(`chat revision requires one confirmation after reload even with auto-confirm enabled (confirm=${confirm})`, async () => {
	const oldAutoConfirm = process.env.PI_GOAL_AUTO_CONFIRM;
	process.env.PI_GOAL_AUTO_CONFIRM = "1";
	const cwd = tempDir("goal-chat-revise-");
	const title: string[] = [];
	const first = createExtensionHarness({ cwd, hasUI: true });
	try {
		await first.sessionStart();
		await first.runCommand("goal-direct", "Original goal");
		const goal = first.core.state.goal!;
		first.core.focus.updateFocused({ ...goal, skipAuditor: true, autoContinue: false, taskList: {
			blockCompletion: true, proposedAt: goal.createdAt, tasks: [{ id: "tested", title: "Tests", status: "complete", evidence: "Passed" }],
		} }, first.ctx);
		const original = first.core.state.goal!;
		const sent = first.userMessages.length;
		const handoff = await first.callTool("update_goal", { status: "revise", reason: "Narrow the scope" });
		assert.match(handoff.content[0].text, /Call propose_goal_draft/);
		assert.equal(first.userMessages.length, sent, "no synthetic user message");
		const activePath = path.join(cwd, original.activePath!);
		const before = parseGoalFile(activePath)!;
		assert.equal(before.objective, "Original goal");
		const h = createExtensionHarness({ cwd, hasUI: true, mode: "rpc", sessionEntries: first.entries, ui: {
			select: async (prompt: string, options: string[]) => {
				title.push(prompt);
				return options[confirm ? 0 : 2];
			},
		} });
		await h.sessionStart();
		assert.equal(activeDraft(h.core)?.requireConfirmation, true);
		const headless = await h.callTool("propose_goal_draft", { objective: "Unconfirmed goal" }, "headless", { ...h.ctx, hasUI: false });
		assert.match(headless.content[0].text, /requires an interactive confirmation/);
		assert.deepEqual(parseGoalFile(activePath), before);
		const result = await h.callTool("propose_goal_draft", { objective: "Narrowed goal" });
		assert.match(result.content[0].text, confirm ? /tweak confirmed/ : /Revision cancelled/);
		assert.equal(title.length, 1);
		assert.match(title[0]!, /Confirm Goal Revision[\s\S]*Narrowed goal/);
		const saved = parseGoalFile(activePath)!;
		assert.equal(saved.id, original.id);
		assert.equal(saved.objective, confirm ? "Narrowed goal" : "Original goal");
		assert.deepEqual(saved.taskList, before.taskList);
		assert.equal(saved.skipAuditor, true);
		assert.equal(activeDraft(h.core), undefined);
		await h.emit("session_shutdown");
	} finally {
		if (oldAutoConfirm === undefined) delete process.env.PI_GOAL_AUTO_CONFIRM;
		else process.env.PI_GOAL_AUTO_CONFIRM = oldAutoConfirm;
		await first.emit("session_shutdown");
		removeDir(cwd);
	}
});

for (const scenario of ["confirm", "cancel", "headless", "changed"] as const) test(`chat archive: ${scenario}`, async () => {
	const cwd = tempDir("goal-chat-archive-");
	let prompts = 0;
	const h = createExtensionHarness({ cwd, hasUI: scenario !== "headless", ui: { confirm: async () => {
		prompts++;
		if (scenario === "changed") {
			const goal = h.core.state.goal!;
			writeActiveGoalFile(h.ctx, { ...goal, objective: "Changed in another session", revision: (goal.revision ?? 0) + 1 });
		}
		return scenario !== "cancel";
	} } });
	try {
		await h.sessionStart();
		await h.runCommand("goal-direct", "Unfinished work");
		const goal = h.core.state.goal!;
		await h.emit("turn_start");
		const result = await h.callTool("update_goal", { status: "archive" });
		assert.equal(prompts, scenario === "headless" ? 0 : 1);
		assert.equal(result.terminate, scenario === "confirm");
		if (scenario === "confirm") {
			assert.match(result.content[0].text, /cleared and archived/);
			assert.equal(h.core.state.goal, null);
			const archive = path.join(cwd, ".pi/goals/archived");
			const [file, ...others] = readdirSync(archive);
			assert.equal(others.length, 0);
			const saved = parseGoalFile(path.join(archive, file!))!;
			assert.equal(saved.id, goal.id);
			assert.equal(saved.status, "paused", "archive is not completion");
		} else {
			assert.match(result.content[0].text, scenario === "changed" ? /changed while confirming/ : scenario === "cancel" ? /cancelled/ : /interactive session/);
			assert.equal(parseGoalFile(path.join(cwd, goal.activePath!))?.id, goal.id);
			assert.equal(h.core.state.goal?.id, goal.id);
		}
	} finally {
		await h.emit("session_shutdown");
		removeDir(cwd);
	}
});
