/**
 * Real `pi -p` runs (text and JSON output) against a fake OpenAI-compatible provider.
 * The first request answers with a `create_goal` call, every later one with "AFTER".
 * Print mode exits when the agent stops, so the model must get a second request in the
 * same run. Before #238 the run ended after create_goal with no output (#238).
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {mkdirSync, writeFileSync} from "node:fs";
import http from "node:http";
import path from "node:path";
import test from "node:test";
import {createGoal} from "../../extensions/goal-record.ts";
import {writeActiveGoalFile} from "../../extensions/storage/goal-files.ts";
import {tempDir, removeDir} from "../support/fs.ts";

const root = path.resolve(import.meta.dirname!, "..", "..");
const PI = path.join(root, "node_modules", ".bin", "pi");
const EXTENSION = path.join(root, "extensions", "goal.ts");

/** Runs real `pi` against a fake provider. Request n answers with `toolCalls[n - 1]`, and every request after the list gets a plain "AFTER" reply. */
async function runPi(t: import("node:test").TestContext, args: string[], options: {toolCalls?: Array<{name: string; args: object}>; seed?: (projectDir: string) => void}) {
	let requests = 0;
	const server = http.createServer((req, res) => {
		req.resume();
		req.on("end", () => {
			requests++;
			res.writeHead(200, {"content-type": "text/event-stream"});
			const chunk = (delta: object, finish: string | null = null) => res.write(`data: ${JSON.stringify({id: "f", object: "chat.completion.chunk", created: 1, model: "fixture", choices: [{index: 0, delta, finish_reason: finish}], ...(finish ? {usage: {prompt_tokens: 10, completion_tokens: 5, total_tokens: 15}} : {})})}\n\n`);
			const call = options.toolCalls?.[requests - 1];
			if (call) {
				chunk({role: "assistant", tool_calls: [{index: 0, id: `call-${requests}`, type: "function", function: {name: call.name, arguments: JSON.stringify(call.args)}}]});
				chunk({}, "tool_calls");
			} else {
				chunk({role: "assistant", content: "AFTER"});
				chunk({}, "stop");
			}
			res.end("data: [DONE]\n\n");
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	t.after(() => server.close());
	const work = tempDir("goal-print-cli-");
	t.after(() => removeDir(work));
	const agentDir = path.join(work, "agent");
	const projectDir = path.join(work, "project");
	mkdirSync(agentDir, {recursive: true});
	mkdirSync(projectDir, {recursive: true});
	options.seed?.(projectDir);
	if (options.seed) writeFileSync(path.join(agentDir, "pi-goal-x-settings.json"), JSON.stringify({autoSelectSingleGoal: true}));
	writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({defaultProvider: "fixture", defaultModel: "fixture", retry: {enabled: false}}));
	writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({providers: {fixture: {baseUrl: `http://127.0.0.1:${(server.address() as {port: number}).port}/v1`, api: "openai-completions", apiKey: "dummy", compat: {supportsDeveloperRole: false, supportsReasoningEffort: false}, models: [{id: "fixture", name: "Fixture"}]}}}));
	const child = spawn(PI, [...args, "-e", EXTENSION, "-ne", "--no-session", "Reply AFTER."], {cwd: projectDir, env: {...process.env, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: "1"}, stdio: ["ignore", "pipe", "pipe"]});
	t.after(() => child.kill("SIGKILL"));
	let stdout = "";
	let stderr = "";
	child.stdout.on("data", (d) => { stdout += d; });
	child.stderr.on("data", (d) => { stderr += d; });
	const code = await new Promise<number | null>((resolve) => child.on("close", resolve));
	return {code, stdout, stderr, requests: () => requests, projectDir};
}

const withOpenGoal = (projectDir: string) => {
	mkdirSync(path.join(projectDir, ".pi", "goals"), {recursive: true});
	writeActiveGoalFile({cwd: projectDir}, createGoal({objective: "Earlier goal", autoContinue: true, sisyphus: false}));
};

const MODES = [["text", ["-p"]], ["json", ["--mode", "json", "-p"]]] as const;

for (const [mode, args] of MODES) test(`pi ${args.join(" ")}: create_goal does not end the run`, {timeout: 40000}, async (t) => {
	const run = await runPi(t, [...args], {toolCalls: [{name: "create_goal", args: {objective: "Say AFTER"}}]});
	assert.equal(run.code, 0, run.stderr);
	assert.equal(run.requests(), 2, `${mode}: the model is asked again after create_goal`);
	assert.ok(run.stdout.includes("AFTER"), `${mode}: the reply is printed, got: ${run.stdout.slice(0, 300)}`);
});

// A goal left over from an earlier session must not make a one-shot run ask questions or hang.
for (const [mode, args] of MODES) test(`pi ${args.join(" ")}: an open goal does not block a one-shot run`, {timeout: 40000}, async (t) => {
	const run = await runPi(t, [...args], {seed: withOpenGoal});
	assert.equal(run.code, 0, run.stderr);
	assert.ok(run.requests() >= 1, `${mode}: the model was asked`);
	assert.ok(run.stdout.includes("AFTER"), `${mode}: the reply is printed, got: ${run.stdout.slice(0, 300)}`);
});

// Setting tasks ends the turn so the continuation can start. A one-shot run has none, so the model must go on.
for (const [mode, args] of MODES) test(`pi ${args.join(" ")}: set_goal_tasks does not end the run`, {timeout: 40000}, async (t) => {
	const run = await runPi(t, [...args], {toolCalls: [{name: "set_goal_tasks", args: {tasks: [{id: "a", title: "First step"}]}}], seed: withOpenGoal});
	assert.equal(run.code, 0, run.stderr);
	assert.equal(run.requests(), 2, `${mode}: the model is asked again after set_goal_tasks`);
	assert.ok(run.stdout.includes("AFTER"), `${mode}: the reply is printed, got: ${run.stdout.slice(0, 300)}`);
});

// update_goal blocked/paused/ready tell the model to stop on purpose, so the run ends there. The test pins that.
for (const call of [{status: "blocked", reason: "Needs a key", attempted_actions: ["looked"]}, {status: "paused", reason: "Pausing"}, {continuation: {kind: "ready"}}]) test(`pi -p: update_goal ${JSON.stringify(call).slice(0, 30)} ends the run on purpose`, {timeout: 40000}, async (t) => {
	const run = await runPi(t, ["-p"], {toolCalls: [{name: "update_goal", args: call}], seed: withOpenGoal});
	assert.equal(run.code, 0, run.stderr);
	assert.equal(run.requests(), 1, "the tool result tells the model to stop");
});
