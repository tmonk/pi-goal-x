/**
 * The path where a goal exists, stage by stage, in a fresh process through pi's
 * real extension loader: loading the extension, session_start (which loads the
 * engine), the first request, and one turn of hooks.
 *
 *   npm run bench:goal            # p50 over 7 fresh processes
 *   npm run bench:goal -- --cold  # compile every file, as on the first start after an install
 */
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const host = path.join(root, "node_modules", "@earendil-works");

async function child() {
	await import(path.join(host, "pi-coding-agent/dist/index.js"));
	await import(path.join(host, "pi-tui/dist/index.js"));
	const { loadExtensions } = await import(path.join(host, "pi-coding-agent/dist/core/extensions/loader.js"));
	const dir = mkdtempSync(path.join(tmpdir(), "goal-path-"));
	const empty = path.join(dir, "empty.ts");
	writeFileSync(empty, "export default function () {}\n");
	await loadExtensions([empty], dir);
	// A project with one active goal and its focus entry in the session.
	mkdirSync(path.join(dir, ".pi/goals/archived"), { recursive: true });
	const now = new Date().toISOString();
	const { createGoal, goalFocusDetails } = await import(path.join(root, "extensions/goal-record.ts"));
	const { writeActiveGoalFile } = await import(path.join(root, "extensions/storage/goal-files.ts"));
	const goal = createGoal({ objective: "Ship the thing.\nSuccess criteria: it ships.", autoContinue: true, sisyphus: false });
	writeActiveGoalFile({ cwd: dir }, goal);
	const entries = [{ type: "custom", customType: "pi-goal-focus", data: goalFocusDetails(goal.id, "created") }];
	const ctx = {
		cwd: dir, hasUI: false, isIdle: () => true, hasPendingMessages: () => false, getSystemPrompt: () => "base", getContextUsage: () => ({ tokens: 20, contextWindow: 1000 }),
		sessionManager: { getBranch: () => entries, getSessionId: () => "bench", getCwd: () => dir, getRoot: () => dir },
		ui: { notify() {}, setStatus() {}, setWidget() {}, setWorkingVisible() {}, onTerminalInput: () => () => {}, select: async () => undefined, input: async () => undefined, confirm: async () => false, custom: async () => undefined },
		modelRegistry: { getAvailable: () => [] }, abort() {}, model: { provider: "p", id: "m" },
	};
	const times = {};
	const time = async (name, fn) => { const t = performance.now(); await fn(); times[name] = performance.now() - t; };
	let extension;
	await time("load", async () => {
		const result = await loadExtensions([path.join(root, "extensions/goal.ts")], dir);
		if (result.errors?.length) throw new Error(JSON.stringify(result.errors));
		extension = result.extensions[0];
	});
	const fire = async (name, event) => { for (const handler of extension.handlers.get(name) ?? []) await handler(event, ctx); };
	await time("sessionStart", () => fire("session_start", { reason: "startup" }));
	const message = (role, text) => ({ role, content: [{ type: "text", text }], timestamp: Date.now() });
	const messages = [message("user", "hello")];
	await time("firstRequest", async () => {
		await fire("before_agent_start", { prompt: "hello", systemPrompt: "base" });
		await fire("context_with_system", { messages, systemPrompt: "base" });
		await fire("before_provider_request", { payload: { messages } });
	});
	await time("turn", async () => {
		await fire("agent_start", {});
		await fire("turn_start", { turnIndex: 0 });
		await fire("message_start", { message: messages[0] });
		const assistant = { ...message("assistant", "ok"), usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15 }, stopReason: "stop" };
		await fire("message_end", { message: assistant });
		await fire("turn_end", { turnIndex: 0, message: assistant, toolResults: [] });
		await fire("context_with_system", { messages: [...messages, assistant], systemPrompt: "base" });
		await fire("agent_end", { messages: [...messages, assistant] });
	});
	console.log(JSON.stringify(times));
}

if (process.argv[2] === "--child") {
	await child();
} else {
	const cold = process.argv.includes("--cold");
	const runs = cold ? 3 : 7;
	const samples = [];
	for (let i = 0; i < runs; i++) {
		const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--child"], { encoding: "utf8", cwd: tmpdir(), env: cold ? { ...process.env, JITI_FS_CACHE: "false" } : process.env });
		if (r.status !== 0) throw new Error(r.stderr || "child failed");
		samples.push(JSON.parse(r.stdout.trim().split("\n").pop()));
	}
	const out = {};
	for (const key of Object.keys(samples[0])) {
		const values = samples.map(s => s[key]).sort((a, b) => a - b);
		out[key] = Math.round(values[Math.floor(runs / 2)] * 10) / 10;
	}
	// How many of our files, and how many KB, the loader read (jiti prints one line per file).
	const debug = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--child"], { encoding: "utf8", cwd: tmpdir(), env: { ...process.env, JITI_DEBUG: "1" } });
	const files = new Set([...(debug.stdout + debug.stderr).replace(/\x1b\[[0-9;]*m/g, "").matchAll(/\[cache\] \[(?:hit|miss)\] \S*?(extensions\/\S+\.ts)/g)].map(match => match[1]));
	out.files = files.size;
	out.kb = Math.round([...files].reduce((sum, file) => sum + statSync(path.join(root, file)).size, 0) / 1024);
	console.log(`goal path (${cold ? "cold jiti cache" : "warm"}, p50 of ${runs} fresh processes, ms): ${JSON.stringify(out)}`);
}
