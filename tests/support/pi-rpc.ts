/**
 * A real `pi --mode rpc` process in a temp project, with this extension loaded, a fake OpenAI-compatible
 * provider and a pretend user who answers dialogs. Tests send slash commands and prompts like a person
 * would and read what the user would see (notifications) and what lands on disk.
 */
import {spawn, type ChildProcess} from "node:child_process";
import {mkdirSync, readdirSync, readFileSync, writeFileSync} from "node:fs";
import http from "node:http";
import path from "node:path";
import type {TestContext} from "node:test";
import {removeDir, tempDir} from "./fs.ts";

const root = path.resolve(import.meta.dirname!, "..", "..");
export const PI = path.join(root, "node_modules", ".bin", "pi");
export const EXTENSION = path.join(root, "extensions", "goal.ts");

export interface ToolCall { name: string; args: object }
/** One scripted model answer: a tool call, or plain text (the auditor answers `<approved/>` this way). */
export type Reply = ToolCall | { text: string } | { status: number };
export interface Dialog { method: string; title: string; options?: string[] }
export interface RpcOptions {
	/** Runs before pi starts, to put goals or settings on disk. */
	seed?: (projectDir: string) => void;
	/** What the fake model answers, one entry per request. Later requests get a plain "DONE" reply. */
	toolCalls?: Reply[];
	/** Picks the answer to a select dialog. Default: the "confirm" option, else the first. */
	choose?: (dialog: Dialog) => string | undefined;
	/** Extra pi-goal-x settings. */
	settings?: Record<string, unknown>;
	/** Extra files in the project, relative path to content. */
	files?: Record<string, string>;
	/** Extra pi arguments. Default `--no-session`; pass `[]` to keep the session on disk. */
	args?: string[];
	/** Start in the folders of an earlier run (see `workDir`), to test a restart. The earlier run's cleanup still deletes them. */
	reuse?: string;
}

export async function startPi(t: TestContext, options: RpcOptions = {}) {
	let requests = 0;
	const requestBodies: any[] = [];
	const server = http.createServer((req, res) => {
		let body = "";
		req.on("data", (d) => { body += d; });
		req.on("end", () => {
			requests++;
			try { requestBodies.push(JSON.parse(body)); } catch {}
			const chunk = (delta: object, finish: string | null = null) => res.write(`data: ${JSON.stringify({id: "f", object: "chat.completion.chunk", created: 1, model: "fixture", choices: [{index: 0, delta, finish_reason: finish}], ...(finish ? {usage: {prompt_tokens: 10, completion_tokens: 5, total_tokens: 15}} : {})})}\n\n`);
			const call = options.toolCalls?.[requests - 1];
			if (call && "status" in call) {
				res.writeHead(call.status, {"content-type": "application/json"});
				res.end(JSON.stringify({error: {type: "server_error", message: "Upstream request failed: Endpoint is unavailable."}}));
				return;
			}
			res.writeHead(200, {"content-type": "text/event-stream", connection: "close"});
			if (call && "text" in call) {
				chunk({role: "assistant", content: call.text});
				chunk({}, "stop");
			} else if (call) {
				chunk({role: "assistant", tool_calls: [{index: 0, id: `call-${requests}`, type: "function", function: {name: call.name, arguments: JSON.stringify(call.args)}}]});
				chunk({}, "tool_calls");
			} else {
				chunk({role: "assistant", content: "DONE"});
				chunk({}, "stop");
			}
			res.end("data: [DONE]\n\n");
		});
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const work = options.reuse ?? tempDir("goal-rpc-e2e-");
	const agentDir = path.join(work, "agent");
	const projectDir = path.join(work, "project");
	mkdirSync(agentDir, {recursive: true});
	mkdirSync(projectDir, {recursive: true});
	if (!options.reuse) options.seed?.(projectDir);
	for (const [file, content] of Object.entries(options.files ?? {})) {
		mkdirSync(path.dirname(path.join(projectDir, file)), {recursive: true});
		writeFileSync(path.join(projectDir, file), content);
	}
	writeFileSync(path.join(agentDir, "settings.json"), JSON.stringify({defaultProvider: "fixture", defaultModel: "fixture", retry: {enabled: false}}));
	writeFileSync(path.join(agentDir, "models.json"), JSON.stringify({providers: {fixture: {baseUrl: `http://127.0.0.1:${(server.address() as {port: number}).port}/v1`, api: "openai-completions", apiKey: "dummy", compat: {supportsDeveloperRole: false, supportsReasoningEffort: false}, models: [{id: "fixture", name: "Fixture"}]}}}));
	writeFileSync(path.join(agentDir, "pi-goal-x-settings.json"), JSON.stringify({autoSelectSingleGoal: true, ...options.settings}));

	const child: ChildProcess = spawn(PI, ["--mode", "rpc", "-e", EXTENSION, "-ne", ...(options.args ?? ["--no-session"])], {cwd: projectDir, env: {...process.env, PI_CODING_AGENT_DIR: agentDir, PI_OFFLINE: "1"}, stdio: ["pipe", "pipe", "pipe"]});
	const notifications: Array<{message: string; type?: string}> = [];
	const dialogs: Dialog[] = [];
	const events: any[] = [];
	let stderr = "";
	child.stderr!.on("data", (d) => { stderr += d; });
	let buffer = "";
	child.stdout!.on("data", (chunk) => {
		buffer += chunk;
		for (let end = buffer.indexOf("\n"); end !== -1; end = buffer.indexOf("\n")) {
			const line = buffer.slice(0, end);
			buffer = buffer.slice(end + 1);
			let event: any;
			try { event = JSON.parse(line); } catch { continue; }
			events.push(event);
			if (event.type !== "extension_ui_request") continue;
			const reply = (fields: object) => child.stdin!.write(JSON.stringify({type: "extension_ui_response", id: event.id, ...fields}) + "\n");
			if (event.method === "notify") notifications.push({message: String(event.message ?? ""), type: event.notifyType});
			else if (event.method === "select") {
				const dialog = {method: "select", title: String(event.title), options: event.options as string[]};
				dialogs.push(dialog);
				reply({value: options.choose ? options.choose(dialog) : dialog.options.find((o) => /confirm.*create/i.test(o)) ?? dialog.options[0]});
			} else if (event.method === "confirm") { dialogs.push({method: "confirm", title: String(event.title)}); reply({confirmed: true}); }
			else if (event.method === "input" || event.method === "editor") { dialogs.push({method: event.method, title: String(event.title)}); reply({value: "Use the stated objective."}); }
		}
	});
	t.after(() => { child.kill("SIGKILL"); server.close(); if (!options.reuse) removeDir(work); });

	const wait = async (what: string, ready: () => boolean, ms = 30000) => {
		const end = Date.now() + ms;
		while (Date.now() < end && !ready()) await new Promise((resolve) => setTimeout(resolve, 25));
		if (!ready()) throw new Error(`timed out waiting for ${what}\nnotifications: ${JSON.stringify(notifications.map((n) => n.message))}\nstderr: ${stderr.slice(0, 500)}`);
	};
	/** Sends a prompt or slash command. Resolves when pi has answered the call. */
	let nextId = 1;
	const send = async (message: string) => {
		const id = `c${nextId++}`;
		child.stdin!.write(JSON.stringify({id, type: "prompt", message}) + "\n");
		await wait(`response to ${message}`, () => events.some((e) => e.type === "response" && e.id === id));
	};
	/** A round trip to pi. Pi answers in order, so everything it did before this call has been seen when it returns. */
	const sync = async () => {
		const id = `y${nextId++}`;
		child.stdin!.write(JSON.stringify({id, type: "get_state"}) + "\n");
		await wait("pi to answer", () => events.some((e) => e.type === "response" && e.id === id));
	};
	const idle = async () => {
		await new Promise((resolve) => setTimeout(resolve, 150));
		const id = `s${nextId++}`;
		await wait("agent idle", () => { child.stdin!.write(JSON.stringify({id, type: "get_state"}) + "\n"); return false; }, 1).catch(() => {});
		await wait("agent idle", () => { const r = [...events].reverse().find((e) => e.type === "response" && e.command === "get_state"); return !!r && r.data?.isStreaming === false; }, 15000).catch(() => {});
	};
	/** Stops pi without a goodbye, like a crash or a closed terminal. */
	const kill = async () => { if (child.exitCode !== null || child.signalCode !== null) return; const exited = new Promise((resolve) => child.once("exit", resolve)); child.kill("SIGKILL"); await exited; };
	const goalFiles = (dir: "" | "archived" = "") => { try { return readdirSync(path.join(projectDir, ".pi", "goals", dir)).filter((n) => n.endsWith(".md") || n.endsWith(".json")); } catch { return []; } };
	/** Text of the notifications since `from`. */
	const said = (from = 0) => notifications.slice(from).map((n) => n.message).join("\n");
	return {kill, workDir: work, send, sync, wait, idle, notifications, dialogs, events, projectDir, goalFiles, said, requests: () => requests, requestBodies, stderr: () => stderr, readProject: (file: string) => readFileSync(path.join(projectDir, file), "utf8")};
}
