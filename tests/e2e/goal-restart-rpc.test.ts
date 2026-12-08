/**
 * Real `pi --mode rpc` runs that stop and come back: the same session reopened with `--continue`
 * while a goal runs or a draft is open, and a provider that fails in the middle of a goal.
 */
import assert from "node:assert/strict";
import {mkdirSync, readdirSync} from "node:fs";
import path from "node:path";
import {describe, it as test} from "node:test";
import {createGoal} from "../../extensions/goal-record.ts";
import {parseGoalFile, writeActiveGoalFile} from "../../extensions/storage/goal-files.ts";
import {startPi} from "../support/pi-rpc.ts";

const seedOne = (extra: object = {}) => (projectDir: string) => {
	mkdirSync(path.join(projectDir, ".pi", "goals"), {recursive: true});
	writeActiveGoalFile({cwd: projectDir}, {...createGoal({objective: "First goal", autoContinue: true, sisyphus: false}), ...extra});
};
const goalOnDisk = (projectDir: string) => {
	const dir = path.join(projectDir, ".pi", "goals");
	const file = readdirSync(dir).find((name) => name.startsWith("active_goal_") && name.endsWith(".md"));
	assert.ok(file, "an active goal file");
	return parseGoalFile(path.join(dir, file))!;
};
const started = () => new Promise((resolve) => setTimeout(resolve, 800));
const sessionFiles = (workDir: string) => { try { return readdirSync(path.join(workDir, "agent", "sessions"), {recursive: true}).filter((name) => String(name).endsWith(".jsonl")); } catch { return []; } };

describe("real pi: restarts and provider errors", {concurrency: true}, () => {
	test("pi is stopped mid-goal and reopened with --continue: the goal is still there and resumes on /goal-resume", {timeout: 60000}, async (t) => {
		const first = await startPi(t, {seed: seedOne(), args: []});
		await started();
		await first.send("work on the goal");
		await first.wait("the first model request", () => first.requests() >= 1);
		await first.kill();
		assert.ok(sessionFiles(first.workDir).length > 0, "the session was saved");
		assert.equal(goalOnDisk(first.projectDir).status, "active", "the goal survived the stop");

		const second = await startPi(t, {reuse: first.workDir, args: ["--continue"]});
		await started();
		const before = second.notifications.length;
		await second.send("/goal-status");
		await second.wait("the status", () => second.notifications.length > before);
		assert.match(second.said(before), /First goal/);
		await second.send("/goal-resume");
		await second.wait("a model request after the restart", () => second.requests() >= 1);
		assert.match(JSON.stringify(second.requestBodies[0].messages), /First goal/, "the model is given the goal again");
		assert.ok(JSON.stringify(second.requestBodies[0].messages).includes("work on the goal"), "the earlier conversation came back with the session");
	});

	test("a tweak draft left open across a restart does not stop /goal-resume from running the goal", {timeout: 60000}, async (t) => {
		const keepChatting = (d: {options?: string[]}) => d.options?.find((o) => /keep refining/i.test(o)) ?? d.options?.[0];
		const first = await startPi(t, {seed: seedOne({autoContinue: false}), args: [], toolCalls: [{name: "propose_goal_draft", args: {objective: "First goal, revised"}}], choose: keepChatting});
		await started();
		await first.send("/goal-tweak make it better");
		await first.wait("the model told to keep refining", () => first.events.some((e) => e.type === "tool_execution_end" && e.toolName === "propose_goal_draft"));
		await new Promise((resolve) => setTimeout(resolve, 500));
		await first.kill();

		const second = await startPi(t, {reuse: first.workDir, args: ["--continue"]});
		await started();
		const requestsBefore = second.requests();
		await second.send("/goal-resume");
		await second.wait("a model turn after /goal-resume", () => second.requests() > requestsBefore);
		assert.equal(goalOnDisk(second.projectDir).objective, "First goal", "the draft never changed the goal");
	});

	test("the provider fails once in the middle of a goal: the goal retries and carries on", {timeout: 60000}, async (t) => {
		const pi = await startPi(t, {seed: seedOne(), toolCalls: [{status: 503}], settings: {}});
		await started();
		await pi.send("work on the goal");
		await pi.wait("the retry notice", () => /Retrying the goal in \d+s/.test(pi.said()), 30000);
		await pi.wait("a request after the failure", () => pi.requests() >= 2, 30000);
		assert.equal(goalOnDisk(pi.projectDir).status, "active", "a provider error does not end the goal");
	});
});
