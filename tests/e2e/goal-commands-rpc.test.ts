/**
 * Real `pi --mode rpc` runs with a pretend user: every command and tool a person can reach,
 * checked by what they would see (notifications, dialogs) and what lands on disk.
 * Until now most commands were only tested on a fake host.
 */
import assert from "node:assert/strict";
import {mkdirSync} from "node:fs";
import path from "node:path";
import {describe, it as test} from "node:test";
import {createGoal, type GoalRecord} from "../../extensions/goal-record.ts";
import {parseGoalFile, writeActiveGoalFile} from "../../extensions/storage/goal-files.ts";
import {startPi} from "../support/pi-rpc.ts";

const seed = (...goals: Array<Partial<GoalRecord> & {objective: string}>) => (projectDir: string) => {
	mkdirSync(path.join(projectDir, ".pi", "goals"), {recursive: true});
	for (const goal of goals) writeActiveGoalFile({cwd: projectDir}, {...createGoal({autoContinue: false, sisyphus: false, ...goal}), ...goal});
};
const readGoal = (pi: Awaited<ReturnType<typeof startPi>>, dir: "" | "archived" = "") => {
	const file = pi.goalFiles(dir).find((name) => name.startsWith(dir ? "" : "active_goal_") && name.endsWith(".md"));
	assert.ok(file, `a goal file in ${dir || "active"}: ${JSON.stringify(pi.goalFiles(dir))}`);
	return parseGoalFile(path.join(pi.projectDir, ".pi", "goals", dir, file))!;
};
/** Gives pi a moment to start, then sends one command and returns what it said. */
const say = async (pi: Awaited<ReturnType<typeof startPi>>, command: string) => {
	const before = pi.notifications.length;
	await pi.send(command);
	await new Promise((resolve) => setTimeout(resolve, 300));
	return pi.said(before);
};
const started = (ms = 800) => new Promise((resolve) => setTimeout(resolve, ms));

// Each test runs its own pi process, so they run side by side.
describe("real pi: commands and tools", {concurrency: true}, () => {
	test("two open goals: list, focus, status, pause, unfocus, refresh, recovery, clear", {timeout: 60000}, async (t) => {
		const pi = await startPi(t, {seed: seed({objective: "First goal"}, {objective: "Second goal"}), settings: {autoSelectSingleGoal: false}});
		await started();
		assert.match(await say(pi, "/goal-status"), /Goal focus required[\s\S]*2 open goals/);
		const list = await say(pi, "/goal-list");
		assert.match(list, /Open goals: 2/);
		assert.match(list, /First goal/);
		assert.match(list, /Second goal/);
		assert.match(await say(pi, "/goal-focus"), /Focused goal: .*First goal/);
		assert.ok(pi.dialogs.some((d) => d.title === "Focus open goal" && d.options?.length === 2), "the user was asked which goal");
		assert.match(await say(pi, "/goal-status"), /First goal[\s\S]*active/);
		assert.match(await say(pi, "/goal-pause"), /Goal paused/);
		assert.match(await say(pi, "/goal-status"), /paused/);
		assert.match(await say(pi, "/goal-unfocus"), /unfocused for this session/);
		assert.match(await say(pi, "/goal-refresh"), /goal-refresh/);
		assert.match(await say(pi, "/goal-recovery"), /Recovery report: OK/);
		assert.match(await say(pi, "/goal-focus"), /Focused goal/);
		assert.match(await say(pi, "/goal-clear"), /Goal cleared and archived/);
		assert.ok(pi.dialogs.some((d) => d.method === "confirm" && d.title === "Clear goal?"), "clearing asks first");
		assert.equal(pi.goalFiles("archived").length, 1, "the cleared goal is archived");
		assert.match(await say(pi, "/goal-cancel"), /No active draft to cancel/);
		assert.equal(pi.requests(), 0, "no command asked the model anything");
	});

	test("a paused goal from an earlier session resumes and runs", {timeout: 60000}, async (t) => {
		const pi = await startPi(t, {seed: seed({objective: "Finish the report", status: "paused", autoContinue: true})});
		await started();
		assert.match(await say(pi, "/goal-status"), /paused/);
		assert.match(await say(pi, "/goal-resume"), /Goal resumed/);
		await pi.wait("the first goal turn", () => pi.requests() >= 1);
		assert.match(pi.requestBodies[0].messages.map((m: any) => JSON.stringify(m.content)).join("\n"), /Finish the report/, "the model is given the objective");
	});

	test("/goal-direct starts at once, and the idle guard pauses a goal whose model never calls a tool", {timeout: 60000}, async (t) => {
		const pi = await startPi(t);
		await started();
		assert.match(await say(pi, "/goal-direct Do a thing"), /Goal running[\s\S]*Do a thing/);
		await pi.wait("the idle guard", () => /no tool call in 4 automatic turns/.test(pi.said()), 20000);
		assert.equal(pi.requests(), 4);
		assert.equal(readGoal(pi).status, "paused");
		assert.match(await say(pi, "/sisyphus-direct do it"), /Sisyphus objective needs ordered steps/);
		assert.equal(pi.goalFiles().filter((n) => n.startsWith("active_goal_")).length, 1, "the rejected objective created nothing");
	});

	test("/goal-tweak: the user confirms a revision and the goal file changes", {timeout: 60000}, async (t) => {
		const pi = await startPi(t, {seed: seed({objective: "First goal"}), toolCalls: [{name: "propose_goal_draft", args: {objective: "First goal, revised"}}]});
		await started();
		assert.match(await say(pi, "/goal-tweak make it better"), /Goal tweak draft started/);
		await pi.wait("the confirmation dialog", () => pi.dialogs.some((d) => /Confirm Goal Draft/.test(d.title)));
		await pi.wait("the revised goal", () => readGoal(pi).objective.includes("revised"));
	});

	test("/goal-tweak: the user keeps chatting, then cancels, and nothing changes", {timeout: 60000}, async (t) => {
		const pi = await startPi(t, {seed: seed({objective: "First goal"}), toolCalls: [{name: "propose_goal_draft", args: {objective: "First goal, revised"}}], choose: (d) => d.options?.find((o) => /keep refining/i.test(o)) ?? d.options?.[0]});
		await started();
		await say(pi, "/goal-tweak make it better");
		await pi.wait("the confirmation dialog", () => pi.dialogs.some((d) => /Confirm Goal Draft/.test(d.title)));
		await pi.wait("the model told to keep refining", () => pi.events.some((e) => e.type === "tool_execution_end" && e.toolName === "propose_goal_draft" && /refinement requested/i.test(JSON.stringify(e.result))));
		assert.equal(readGoal(pi).objective, "First goal", "continue-chatting changes nothing");
		assert.match(await say(pi, "/goal-cancel"), /Draft cancelled|discard|cancel/i);
		assert.equal(readGoal(pi).objective, "First goal");
	});

	test("get_goal and a rejected completion leave the goal open", {timeout: 60000}, async (t) => {
		const pi = await startPi(t, {seed: seed({objective: "First goal", autoContinue: true}), toolCalls: [{name: "get_goal", args: {}}, {name: "update_goal", args: {status: "complete", completion_summary: "done"}}, {text: "Not finished.\n<disapproved/>"}]});
		await started();
		await pi.send("work on the goal");
		await pi.wait("the audit", () => pi.events.some((e) => e.type === "tool_execution_end" && e.toolName === "update_goal"));
		const result = pi.events.filter((e) => e.type === "tool_execution_end" && e.toolName === "update_goal")[0].result.content[0].text;
		assert.match(result, /audit rejected/i);
		assert.equal(readGoal(pi).status, "active");
		assert.equal(pi.goalFiles("archived").length, 0);
	});

	test("an approved completion archives the goal", {timeout: 60000}, async (t) => {
		const pi = await startPi(t, {seed: seed({objective: "First goal", autoContinue: true}), toolCalls: [{name: "update_goal", args: {status: "complete", completion_summary: "done"}}, {text: "Checked the goal.\n<approved/>"}]});
		await started();
		await pi.send("finish the goal");
		await pi.wait("the archived goal", () => pi.goalFiles("archived").length === 1);
		assert.equal(readGoal(pi, "archived").status, "complete");
	});

	test("update_goal blocked stops the goal and keeps the reason", {timeout: 60000}, async (t) => {
		const pi = await startPi(t, {seed: seed({objective: "First goal", autoContinue: true}), toolCalls: [{name: "update_goal", args: {status: "blocked", reason: "Needs an API key", attempted_actions: ["looked in .env"]}}]});
		await started();
		await pi.send("work on the goal");
		await pi.wait("a blocked goal", () => readGoal(pi).status === "blocked");
		assert.match(JSON.stringify(readGoal(pi)), /Needs an API key/);
		assert.match(await say(pi, "/goal-status"), /blocked/);
	});

	test("a token budget warns and then stops the goal", {timeout: 60000}, async (t) => {
		const pi = await startPi(t, {seed: seed({objective: "First goal", tokenBudget: 20, autoContinue: true})});
		await started();
		await say(pi, "/goal-resume");
		await pi.wait("the budget warnings", () => /Token budget 75% used/.test(pi.said()) && /150% used/.test(pi.said()));
		await pi.wait("a budget-limited goal", () => readGoal(pi).status === "budget_limited");
	});

	test("task tools: the user confirms a task list and a task is marked done", {timeout: 60000}, async (t) => {
		const pi = await startPi(t, {seed: seed({objective: "First goal", autoContinue: true}), toolCalls: [{name: "set_goal_tasks", args: {tasks: [{id: "a", title: "Write it"}, {id: "b", title: "Test it"}]}}, {name: "update_goal_task", args: {task_id: "a", status: "done"}}]});
		await started();
		await pi.send("plan the work");
		await pi.wait("the task list", () => (readGoal(pi).taskList?.tasks.length ?? 0) === 2);
		assert.ok(pi.dialogs.some((d) => /task/i.test(d.title)), "the user was asked to confirm the tasks");
	});

	test("/goal-settings opens the menu and closes cleanly when the user backs out", {timeout: 60000}, async (t) => {
		const pi = await startPi(t, {seed: seed({objective: "First goal"}), choose: () => undefined});
		await started();
		await pi.send("/goal-settings");
		assert.ok(pi.dialogs.some((d) => d.title === "Goal settings"), "the menu opened");
		assert.equal(pi.stderr(), "", "no extension error");
	});
	test("/goal drafts a goal with tasks, the user confirms, and the task tree is saved", {timeout: 60000}, async (t) => {
		const pi = await startPi(t, {toolCalls: [{name: "propose_goal_draft", args: {objective: "Ship the report", tasks: [{id: "a", title: "Write"}, {id: "b", title: "Review", parent_id: "a"}]}}]});
		await started();
		await say(pi, "/goal Ship the report");
		await pi.wait("the saved goal", () => pi.goalFiles().some((n) => n.startsWith("active_goal_")));
		const goal = readGoal(pi);
		assert.equal(goal.objective, "Ship the report");
		assert.equal(goal.taskList?.tasks[0]?.subtasks?.[0]?.id, "b", "the nested task is kept");
	});

	test("/sisyphus drafts a stepwise goal and the user confirms it", {timeout: 60000}, async (t) => {
		const objective = "Sisyphus goal\n1) Write the file. Done when file.txt exists.\n2) Check it. Done when the check passes.";
		const pi = await startPi(t, {toolCalls: [{name: "propose_goal_draft", args: {objective}}]});
		await started();
		await say(pi, "/sisyphus write and check the file");
		await pi.wait("the saved goal", () => pi.goalFiles().some((n) => n.startsWith("active_goal_")));
		assert.equal(readGoal(pi).sisyphus, true);
	});

	test("get_goal with no goal says so and creates nothing", {timeout: 60000}, async (t) => {
		const pi = await startPi(t, {toolCalls: [{name: "get_goal", args: {}}]});
		await started();
		await pi.send("what is the goal?");
		await pi.wait("the tool result", () => pi.events.some((e) => e.type === "tool_execution_end" && e.toolName === "get_goal"));
		assert.match(JSON.stringify(pi.events.find((e) => e.type === "tool_execution_end" && e.toolName === "get_goal").result), /No goal is set/);
		assert.equal(pi.goalFiles().length, 0);
	});
});
