import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { createFakeHost } from "../support/extension-harness.ts";
import { removeDir, tempDir } from "../support/fs.ts";
import { createGoal, goalFocusDetails } from "../../extensions/goal-record.ts";
import { writeActiveGoalFile } from "../../extensions/storage/goal-files.ts";
import sourceShell from "../../extensions/goal-shell.ts";

/** The compiled extension (npm run build) must be the same extension as the source. */
async function builtShell() {
	const out = path.join(tempDir("pi-goal-dist-"), "dist");
	const { buildDist: build } = await import("../../scripts/build-dist.mjs" as string) as { buildDist: (out: string) => Promise<void> };
	await build(out);
	// The same pi packages the source tests use (the test runner swaps in its adapters).
	(globalThis as Record<symbol, unknown>)[Symbol.for("pi-goal-x.host")] = {
		"@earendil-works/pi-ai": await import("@earendil-works/pi-ai"),
		"@earendil-works/pi-coding-agent": await import("@earendil-works/pi-coding-agent"),
		"@earendil-works/pi-tui": await import("@earendil-works/pi-tui"),
		typebox: await import("typebox"),
	};
	return (await import(path.join(out, "shell.js"))).default as typeof sourceShell;
}

/** What the host sees at startup: tools with their schemas, command names and texts, and which events are handled. */
const registered = (h: ReturnType<typeof createFakeHost>) => JSON.stringify({
	tools: h.toolNames.map(name => h.tools.get(name)),
	commands: h.commandNames.map(name => [name, h.commands.get(name).description]),
	events: [...h.handlers.keys()],
});

test("the compiled extension registers the same tools, commands and events as the source, and runs a goal session", async () => {
	const built = await builtShell();
	const project = tempDir("pi-goal-built-");
	try {
		const goal = createGoal({ objective: "Ship it.\nSuccess criteria: it ships.", autoContinue: true, sisyphus: false });
		mkdirSync(path.join(project, ".pi/goals"), { recursive: true });
		writeActiveGoalFile({ cwd: project }, goal);
		const entries = [{ type: "custom", customType: "pi-goal-focus", data: goalFocusDetails(goal.id, "created") }];
		const start = async (shell: typeof sourceShell) => {
			const h = createFakeHost({ cwd: project });
			await shell(h.pi as never);
			const before = registered(h);
			const ctx = { ...h.ctx, sessionManager: { ...h.ctx.sessionManager, getBranch: () => entries } };
			await h.handlers.get("session_start")!({ reason: "startup" }, ctx);
			const messages = [{ role: "user", content: [{ type: "text", text: "go" }], timestamp: 1 }];
			const results = [];
			for (const [name, event] of [["before_agent_start", { prompt: "go", systemPrompt: "base" }], ["context_with_system", { messages, systemPrompt: "base" }], ["before_provider_request", { payload: { messages } }]] as const) {
				results.push(await h.handlers.get(name)!(event, ctx) ?? null);
			}
			return { before, after: registered(h), request: JSON.stringify(results) };
		};
		const fromSource = await start(sourceShell), fromBuild = await start(built);
		assert.equal(fromBuild.before, fromSource.before, "the startup registrations differ");
		assert.equal(fromBuild.after, fromSource.after, "the registrations after the engine loaded differ");
		assert.equal(fromBuild.request.replace(/[a-z0-9]{8}-[a-z0-9]{6}/g, "#"), fromSource.request.replace(/[a-z0-9]{8}-[a-z0-9]{6}/g, "#"), "the request differs");
	} finally {
		removeDir(project);
	}
});
