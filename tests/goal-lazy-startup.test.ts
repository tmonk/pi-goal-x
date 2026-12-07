import assert from "node:assert/strict";
import { mkdirSync, writeFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createExtensionHarness, type ExtensionHarness } from "./support/extension-harness.ts";
import { createGoal, goalFocusDetails } from "../extensions/goal-record.ts";
import { writeActiveGoalFile } from "../extensions/storage/goal-files.ts";
import { loadGoalSettings } from "../extensions/settings/resolve.ts";
import { startupSettings } from "../extensions/goal-startup.ts";
import { invalidateGoalSettingsCache } from "../extensions/settings/files.ts";
import { removeDir, tempDir } from "./support/fs.ts";
import type { GoalCore } from "../extensions/goal-state.ts";

/** Everything the extension asked the host to do. Ids and hashes are random per project, so they are masked. */
function observed(h: ExtensionHarness) {
	return mask({
		activeTools: h.activeTools,
		toolHistory: h.toolHistory,
		entries: h.entries,
		notifications: h.notifications,
		userMessages: h.userMessages,
		sentMessages: h.sentMessages,
	});
}

function mask<T>(value: T): T {
	return JSON.parse(JSON.stringify(value).replace(/[a-z0-9]{8}-[a-z0-9]{6}/g, "#id").replace(/"(prefixHash|state|scope)":"[^"]*"/g, '"$1":"#"'));
}

const settle = () => new Promise<void>(resolve => setImmediate(resolve));
const message = (role: string, text: string) => ({ role, content: [{ type: "text", text }], timestamp: 1 });

/** One agent run, with the events pi sends and the result of each handler. */
async function run(h: ExtensionHarness, prompt: string) {
	const user = message("user", prompt), reply = { ...message("assistant", "Done."), usage: { input: 10, output: 5, cacheRead: 0, cacheWrite: 0, totalTokens: 15 }, stopReason: "stop" };
	const results: unknown[] = [];
	for (const [name, event] of [
		["before_agent_start", { prompt, systemPrompt: "base" }], ["agent_start", {}], ["turn_start", { turnIndex: 0 }], ["message_start", { message: user }],
		["context_with_system", { messages: [user], systemPrompt: "base" }], ["before_provider_request", { payload: { messages: [user] } }],
		["message_end", { message: reply }], ["turn_end", { turnIndex: 0, message: reply, toolResults: [] }],
		["agent_end", { messages: [user, reply] }], ["agent_settled", {}],
	] as const) results.push(await h.emit(name, event));
	await settle();
	return results;
}

function project(prefix: string, withGoal = false): { cwd: string; entries: unknown[] } {
	const cwd = tempDir(prefix);
	mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
	const entries: unknown[] = [];
	if (withGoal) {
		const goal = createGoal({ objective: "Ship it.\nSuccess criteria: shipped.", autoContinue: false, sisyphus: false });
		writeActiveGoalFile({ cwd }, goal);
		entries.push({ type: "custom", customType: "pi-goal-focus", data: goalFocusDetails(goal.id, "created") });
	}
	return { cwd, entries };
}

/** The same project twice, one per host, so the two runs cannot touch each other's files. */
function both(prefix: string, withGoal = false) {
	const projects = [project(prefix, withGoal), project(prefix, withGoal)];
	// A goal gets a fresh id in each project, so the second project is made to match the first.
	const [eager, lazy] = projects.map(({ cwd, entries }, index) => createExtensionHarness({ cwd, sessionEntries: [...entries], lazy: index === 1, sessionId: index === 1 ? "lazy" : "eager" })) as [ExtensionHarness, ExtensionHarness];
	return { eager, lazy, cleanup: () => projects.forEach(({ cwd }) => removeDir(cwd)) };
}

test("a session with no goal never loads the engine, and the host sees the same as with it", async () => {
	const { eager, lazy, cleanup } = both("lazy-none-");
	try {
		const results: unknown[][] = [];
		for (const h of [eager, lazy]) {
			await h.sessionStart("startup");
			results.push(await run(h, "hello"));
			await h.emit("session_shutdown");
		}
		assert.equal(lazy.core, undefined, "no goal, so nothing of the engine loaded");
		assert.deepEqual(observed(lazy), observed(eager));
		// With no goal the engine hands back the messages as they are; the shell hands back nothing.
		const unchanged = (list: unknown[]) => list.map(item => (item as { messages?: unknown } | undefined)?.messages ? undefined : item);
		assert.deepEqual(unchanged(results[1]!), unchanged(results[0]!));
		assert.deepEqual(lazy.toolNames, eager.toolNames);
		assert.deepEqual(lazy.commandNames, eager.commandNames);
		assert.ok(lazy.activeTools.includes("create_goal"), "the goal tools are advertised");
	} finally { cleanup(); }
});

test("a goal file, or an entry of ours in the session, loads the engine at session start", async () => {
	const { eager, lazy, cleanup } = both("lazy-goal-", true);
	try {
		for (const h of [eager, lazy]) await h.sessionStart("startup");
		assert.ok(lazy.core, "engine loaded");
		assert.equal(lazy.core.state.goal?.objective, eager.core.state.goal?.objective);
		assert.deepEqual(observed(lazy), observed(eager));
		assert.deepEqual(mask(await run(lazy, "hello")), mask(await run(eager, "hello")));
		assert.deepEqual(observed(lazy), observed(eager));
	} finally { cleanup(); }
});

test("a goal created by a tool in the middle of a run ends in the same state", async () => {
	const { eager, lazy, cleanup } = both("lazy-tool-");
	try {
		for (const h of [eager, lazy]) {
			await h.sessionStart("startup");
			const user = message("user", "start a goal");
			await h.emit("before_agent_start", { prompt: "start a goal", systemPrompt: "base" });
			await h.emit("agent_start", {});
			await h.emit("turn_start", { turnIndex: 0 });
			await h.emit("message_start", { message: user });
			await h.emit("tool_call", { toolName: "create_goal", toolCallId: "c1", input: { objective: "Ship it.\nSuccess criteria: shipped." } });
			await h.callTool("create_goal", { objective: "Ship it.\nSuccess criteria: shipped." });
			await h.emit("tool_execution_end", { toolName: "create_goal", toolCallId: "c1" });
			await settle();
		}
		assert.ok(lazy.core, "the tool loaded the engine");
		assert.equal(lazy.core.state.goal?.status, eager.core.state.goal?.status);
		assert.equal(lazy.core.state.goal?.objective, eager.core.state.goal?.objective);
		assert.deepEqual(observed(lazy), observed(eager));
	} finally { cleanup(); }
});

test("a command loads the engine and runs", async () => {
	const { cwd, entries } = project("lazy-command-");
	try {
		const lazy = createExtensionHarness({ cwd, sessionEntries: entries, lazy: true, sessionId: "s" });
		await lazy.sessionStart("startup");
		assert.equal(lazy.core, undefined);
		await lazy.runCommand("goal-list");
		assert.ok(lazy.core, "engine loaded");
		assert.match(lazy.notifications.join("\n"), /No open goals|no .*goal/i);
	} finally { removeDir(cwd); }
});

test("a goal file that appears before the next session start is found", async () => {
	const { cwd, entries } = project("lazy-appears-");
	try {
		const lazy = createExtensionHarness({ cwd, sessionEntries: entries, lazy: true, sessionId: "s" });
		await lazy.sessionStart("startup");
		assert.equal(lazy.core, undefined);
		writeActiveGoalFile({ cwd }, createGoal({ objective: "Late.\nSuccess criteria: found.", autoContinue: false, sisyphus: false }));
		await lazy.sessionStart("resume");
		assert.equal((lazy.core as GoalCore).state.goalsById.size, 1);
	} finally { removeDir(cwd); }
});

test("a host RPC request loads the engine and is answered", async () => {
	const { cwd, entries } = project("lazy-rpc-");
	try {
		const replies: unknown[] = [];
		const listeners = new Map<string, (data: unknown) => void>();
		const events = { on: (name: string, fn: (data: unknown) => void) => { listeners.set(name, fn); return () => listeners.delete(name); }, emit: (name: string, data: unknown) => { if (name.startsWith("pi-goal:rpc:v1:reply:")) replies.push(data); } };
		const lazy = createExtensionHarness({ cwd, sessionEntries: entries, lazy: true, sessionId: "s", pi: { events } });
		await lazy.sessionStart("startup");
		assert.equal(lazy.core, undefined);
		listeners.get("pi-goal:rpc:v1:request")!({ v: 1, requestId: "r1", sessionId: "s", method: "snapshot" });
		for (let end = Date.now() + 5000; Date.now() < end && replies.length === 0;) await new Promise(resolve => setTimeout(resolve, 10));
		assert.ok(lazy.core, "engine loaded by the request");
		assert.equal(replies.length, 1);
	} finally { removeDir(cwd); }
});

test("the startup settings read what the full settings read", () => {
	const cwd = tempDir("lazy-settings-");
	try {
		const global = path.join(cwd, "global.json");
		const cases: Array<[unknown, unknown, Record<string, string | undefined>]> = [
			[{}, {}, {}],
			[{ disableTasks: true }, {}, {}],
			[{ disableTasks: "false" }, { disableTasks: true }, {}],
			[{ locale: "xx" }, { locale: " yy " }, {}],
			[{}, {}, { PI_GOAL_LOCALE: "zz", PI_GOAL_DISABLE_TASKS: "true" }],
			[{ commands: { goal: ["g", "go now"], "goal-pause": [] } }, { commands: { goal: ["p"], nope: ["x"], "goal-list": "bad" } }, {}],
			[{ commands: "bad" }, { commands: {} }, {}],
			[{ goalsRoot: "~/x" }, {}, {}],
		];
		for (const [globalLayer, projectLayer, env] of cases) {
			mkdirSync(path.join(cwd, ".pi"), { recursive: true });
			writeFileSync(global, JSON.stringify(globalLayer));
			writeFileSync(path.join(cwd, ".pi", "pi-goal-x-settings.json"), JSON.stringify(projectLayer));
			const environment = { ...process.env, PI_GOAL_GLOBAL_SETTINGS_FILE: global, PI_GOAL_LOCALE: undefined, PI_GOAL_DISABLE_TASKS: undefined, ...env } as NodeJS.ProcessEnv;
			invalidateGoalSettingsCache();
			const full = loadGoalSettings(cwd, environment), startup = startupSettings(cwd, environment);
			assert.deepEqual(startup.commands, full.commands, JSON.stringify([globalLayer, projectLayer, env]));
			assert.equal(startup.locale, full.locale);
			assert.equal(startup.disableTasks, full.disableTasks);
			assert.equal(startup.customGoalsRoot, full.goalsRoot !== undefined);
		}
	} finally { removeDir(cwd); }
});

test("a command shortcut works before there is a goal, and the engine loads when it is pressed", async () => {
	const key = "\x1b[121;6u"; // kitty protocol: ctrl+shift+y
	const projects = [project("lazy-key-"), project("lazy-key-")];
	const hosts = projects.map(({ cwd, entries }, index) => {
		writeFileSync(path.join(cwd, ".pi", "pi-goal-x-settings.json"), JSON.stringify({ keybindings: { commands: { "goal-status": "ctrl+shift+y" } } }));
		return createExtensionHarness({ cwd, sessionEntries: [...entries], hasUI: true, lazy: index === 1, sessionId: index === 1 ? "lazy" : "eager" });
	}) as [ExtensionHarness, ExtensionHarness];
	try {
		const [eager, lazy] = hosts;
		for (const h of hosts) await h.sessionStart("startup");
		assert.equal(lazy.core, undefined, "no goal, so the engine is not loaded yet");
		// The code that knows the keys loads in the background; give it a moment.
		for (let waited = 0; waited < 500 && lazy.terminalInput("x") === undefined && lazy.terminalInput(key) === undefined; waited += 10) await new Promise(resolve => setTimeout(resolve, 10));
		assert.deepEqual(eager.terminalInput(key), { consume: true });
		for (let waited = 0; waited < 3000 && (lazy.notifications.length === 0 || eager.notifications.length === 0); waited += 10) await new Promise(resolve => setTimeout(resolve, 10));
		assert.ok(lazy.core, "the shortcut loaded the engine");
		assert.deepEqual(lazy.notifications, eager.notifications);
		assert.ok(lazy.notifications.length > 0, "the command ran");
	} finally { for (const { cwd } of projects) removeDir(cwd); }
});
