/**
 * Real `pi -p` runs (text and JSON output) against a fake OpenAI-compatible provider.
 * A request answers with its tool call from the list, or "AFTER". Print mode exits when
 * the agent stops, so the model must get its next request in the same run (#238), and a
 * run that works on a goal goes on until the goal ends (docs/agents.md).
 */
import assert from "node:assert/strict";
import {spawn} from "node:child_process";
import {existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import http from "node:http";
import path from "node:path";
import test, {describe} from "node:test";
import {createGoal} from "../../extensions/goal-record.ts";
import {writeActiveGoalFile} from "../../extensions/storage/goal-files.ts";
import {tempDir, removeDir} from "../support/fs.ts";

const root = path.resolve(import.meta.dirname!, "..", "..");
const PI = path.join(root, "node_modules", ".bin", "pi");
const EXTENSION = path.join(root, "extensions", "goal.ts");

/** Runs real `pi` against a fake provider. Request n answers with `toolCalls[n - 1]`, and every request after the list gets a plain "AFTER" reply. */
async function runPi(t: import("node:test").TestContext, args: string[], options: {rpcUser?: boolean; toolCalls?: ReadonlyArray<{name: string; args: object} | undefined>; seed?: (projectDir: string) => void; prompt?: string; settings?: object}) {
	let requests = 0;
	const server = http.createServer((req, res) => {
		req.resume();
		req.on("end", () => {
			requests++;
			res.writeHead(200, {"content-type": "text/event-stream", connection: "close"});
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
	if (options.settings) writeFileSync(path.join(agentDir, "pi-goal-x-settings.json"), JSON.stringify(options.settings));
	writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({defaultProvider: "fixture", defaultModel: "fixture", retry: {enabled: false}}));
	writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({providers: {fixture: {baseUrl: `http://127.0.0.1:${(server.address() as {port: number}).port}/v1`, api: "openai-completions", apiKey: "dummy", compat: {supportsDeveloperRole: false, supportsReasoningEffort: false}, models: [{id: "fixture", name: "Fixture"}]}}}));
	const child = spawn(PI, [...args, "-e", EXTENSION, "-ne", "--no-session", ...(options.rpcUser ? [] : [options.prompt ?? "Reply AFTER."])], {cwd: projectDir, env: {...process.env, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: "1"}, stdio: [options.rpcUser ? "pipe" : "ignore", "pipe", "pipe"]});
	const asked: string[] = [];
	if (options.rpcUser) {
		// A pretend user in front of `pi --mode rpc`: confirms every proposal and answers other questions simply.
		let buffer = "";
		child.stdout!.on("data", (chunk) => {
			buffer += chunk;
			for (let end = buffer.indexOf("\n"); end !== -1; end = buffer.indexOf("\n")) {
				const line = buffer.slice(0, end);
				buffer = buffer.slice(end + 1);
				try {
					const event = JSON.parse(line);
					if (event.type !== "extension_ui_request" || !event.id) continue;
					if (event.method === "select") {
						asked.push(String(event.title).split("\n")[0] ?? "");
						const choice = (event.options as string[]).find((option) => /confirm.*create/i.test(option)) ?? event.options[0];
						child.stdin!.write(JSON.stringify({type: "extension_ui_response", id: event.id, value: choice}) + "\n");
					} else if (event.method === "confirm") {
						child.stdin!.write(JSON.stringify({type: "extension_ui_response", id: event.id, confirmed: true}) + "\n");
					} else if (event.method === "input" || event.method === "editor") {
						child.stdin!.write(JSON.stringify({type: "extension_ui_response", id: event.id, value: "Use the stated objective."}) + "\n");
					}
				} catch {}
			}
		});
		child.stdin!.write(JSON.stringify({type: "prompt", message: options.prompt ?? ""}) + "\n");
	}
	t.after(() => child.kill("SIGKILL"));
	let stdout = "";
	let stderr = "";
	child.stdout!.on("data", (d) => { stdout += d; });
	child.stderr!.on("data", (d) => { stderr += d; });
	if (options.rpcUser) {
		// RPC never exits on its own: wait for the goal file and the model's reply, then stop it.
		const end = Date.now() + 25000;
		const goalSaved = () => { try { return readdirSync(path.join(projectDir, ".pi", "goals")).some((name) => name.startsWith("active_goal_")); } catch { return false; } };
		while (Date.now() < end && !(goalSaved() && requests >= 2)) await new Promise((resolve) => setTimeout(resolve, 100));
		child.kill("SIGKILL");
	}
	const code = options.rpcUser ? 0 : await new Promise<number | null>((resolve) => child.on("close", resolve));
	return {asked,code, stdout, stderr, requests: () => requests, projectDir};
}

const withOpenGoal = (projectDir: string) => {
	mkdirSync(path.join(projectDir, ".pi", "goals"), {recursive: true});
	writeActiveGoalFile({cwd: projectDir}, createGoal({objective: "Earlier goal", autoContinue: true, sisyphus: false}));
};

const MODES = [["text", ["-p"]], ["json", ["--mode", "json", "-p"]]] as const;
const COMPLETE = {name: "update_goal", args: {status: "complete"}};
const NO_AUDIT = {disabled: true, autoSelectSingleGoal: true};
/** A model that only talks is paused after 4 automatic turns, which exits 4. */
const PAUSED = 4;

// Each test starts its own pi process, so they run side by side.
describe("real pi: print and json modes", {concurrency: 4}, () => {
	for (const [mode, args] of MODES) test(`pi ${args.join(" ")}: create_goal runs on until the goal is complete`, {timeout: 40000}, async (t) => {
		const run = await runPi(t, [...args], {settings: NO_AUDIT, toolCalls: [{name: "create_goal", args: {objective: "Say AFTER"}}, undefined, COMPLETE]});
		assert.equal(run.code, 0, run.stderr);
		assert.equal(run.requests(), 3, `${mode}: asked again after create_goal, then by the goal`);
		assert.match(mode === "text" ? run.stdout : run.stderr, /Goal \S+: complete/);
	});

	for (const [mode, args] of MODES) test(`pi ${args.join(" ")}: /goal-direct runs the goal and reports how it ended`, {timeout: 40000}, async (t) => {
		const run = await runPi(t, [...args], {prompt: "/goal-direct Say AFTER", settings: NO_AUDIT, toolCalls: [undefined, COMPLETE]});
		assert.equal(run.code, 0, run.stderr);
		assert.equal(run.requests(), 2, `${mode}: the goal ran to completion`);
		assert.match(mode === "text" ? run.stdout : run.stderr, /Goal \S+: complete/);
		if (mode === "json") {
			const states = run.stdout.split("\n").filter(Boolean).map(line => JSON.parse(line)).filter(event => event.type === "entry_appended" && event.entry.customType === "pi-goal-state").map(event => `${event.entry.data.status}/${event.entry.data.next}`);
			assert.deepEqual(states, ["active/turn", "complete/none"]);
		}
	});

	test("pi -p: a goal that stops making progress exits 4 with the reason", {timeout: 40000}, async (t) => {
		const run = await runPi(t, ["-p"], {prompt: "/goal-direct Say AFTER"});
		assert.equal(run.code, PAUSED, run.stderr);
		assert.equal(run.requests(), 4);
		assert.match(run.stdout, /paused\. The agent made no tool call/);
	});

	test("pi -p: a token budget used up in the first turn exits 5", {timeout: 40000}, async (t) => {
		const run = await runPi(t, ["-p"], {prompt: "/goal Say AFTER", settings: NO_AUDIT, toolCalls: [{name: "propose_goal_draft", args: {objective: "Say AFTER", token_budget: 1}}]});
		assert.equal(run.code, 5, run.stderr);
		assert.match(run.stdout, /Goal \S+: budget limited/);
	});

	test("pi -p: goal commands print their result", {timeout: 40000}, async (t) => {
		const status = await runPi(t, ["-p"], {prompt: "/goal-status"});
		assert.equal(status.code, 0, status.stderr);
		assert.match(status.stdout, /No goal is set/);
		const clear = await runPi(t, ["-p"], {prompt: "/goal-clear", seed: withOpenGoal});
		assert.equal(clear.code, 1);
		assert.match(clear.stdout, /interactive session to confirm clearing/);
		assert.equal(clear.requests(), 0);
	});

	// A goal left over from an earlier session must not make a one-shot run ask questions or hang.
	for (const [mode, args] of MODES) test(`pi ${args.join(" ")}: an open goal does not block a one-shot run`, {timeout: 40000}, async (t) => {
		const run = await runPi(t, [...args], {seed: withOpenGoal});
		assert.equal(run.code, PAUSED, run.stderr);
		assert.ok(run.requests() >= 1, `${mode}: the model was asked`);
		assert.ok(run.stdout.includes("AFTER"), `${mode}: the reply is printed, got: ${run.stdout.slice(0, 300)}`);
	});

	// Setting tasks ends the turn so the continuation can start. A one-shot run has none, so the model must go on.
	for (const [mode, args] of MODES) test(`pi ${args.join(" ")}: set_goal_tasks does not end the run`, {timeout: 40000}, async (t) => {
		const run = await runPi(t, [...args], {settings: NO_AUDIT, toolCalls: [{name: "set_goal_tasks", args: {tasks: [{id: "a", title: "First step"}]}}, COMPLETE], seed: withOpenGoal});
		assert.equal(run.code, 0, run.stderr);
		assert.equal(run.requests(), 2, `${mode}: the model is asked again after set_goal_tasks`);
	});

	// update_goal blocked and paused stop the run on purpose. The test pins that and the exit codes.
	for (const [call, code] of [[{status: "blocked", reason: "Needs a key", attempted_actions: ["looked"]}, 3], [{status: "paused", reason: "Pausing"}, 4]] as const) test(`pi -p: update_goal ${call.status} ends the run with exit ${code}`, {timeout: 40000}, async (t) => {
		const run = await runPi(t, ["-p"], {toolCalls: [{name: "update_goal", args: call}], seed: withOpenGoal});
		assert.equal(run.code, code, run.stderr);
		assert.equal(run.requests(), 1, "the tool result tells the model to stop");
	});

	// `/goal <topic>` drafts a goal. With no user to ask, the proposal confirms itself and the run goes on with the goal.
	for (const [mode, args] of MODES) test(`pi ${args.join(" ")}: /goal drafts, creates and finishes a goal`, {timeout: 40000}, async (t) => {
		const run = await runPi(t, [...args], {prompt: "/goal Say AFTER", settings: NO_AUDIT, toolCalls: [{name: "propose_goal_draft", args: {objective: "Say AFTER"}}, COMPLETE]});
		assert.equal(run.code, 0, run.stderr);
		assert.ok(!run.stderr.includes("stale"), run.stderr);
		assert.equal(run.requests(), 2, `${mode}: the draft turn ran and the model finished the goal`);
		assert.match(mode === "text" ? run.stdout : run.stderr, /Goal \S+: complete/);
	});

	// Hooks and sinks deliver in the background, and a one-shot run ends right after.
	test("pi -p: hooks and sinks get the event before the process exits", {timeout: 40000}, async (t) => {
		const settings = {hooks: {goal_created: "echo created > hook.txt"}, sinks: {jsonl: "events.jsonl"}};
		const run = await runPi(t, ["-p"], {settings, toolCalls: [{name: "create_goal", args: {objective: "Say AFTER"}}]});
		assert.equal(run.code, PAUSED, run.stderr);
		assert.match(readFileSync(path.join(run.projectDir, "..", "agent", "events.jsonl"), "utf8"), /goal_created/);
		assert.ok(existsSync(path.join(run.projectDir, "hook.txt")), "the hook ran");
	});

	// The same draft in a live `pi --mode rpc` with a pretend user who answers the dialogs.
	test("pi --mode rpc: a user confirms a /goal draft and the goal is created", {timeout: 40000}, async (t) => {
		const run = await runPi(t, ["--mode", "rpc"], {rpcUser: true, prompt: "/goal Say AFTER", toolCalls: [{name: "propose_goal_draft", args: {objective: "Say AFTER"}}]});
		assert.ok(run.asked.some((title) => /confirm/i.test(title)), `the user was asked to confirm, got: ${JSON.stringify(run.asked)}`);
		assert.ok(run.requests() >= 2, "the draft turn ran, then the goal carried on (auto-continue)");
		assert.ok(readdirSync(path.join(run.projectDir, ".pi", "goals")).some((name) => name.startsWith("active_goal_")), "the confirmed goal was saved");
	});
});
