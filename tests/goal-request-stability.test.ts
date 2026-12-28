/**
 * What the extension puts in every model request must be small and must not
 * change on its own. A request that differs early (tool definitions, the goal
 * policy) is a prompt-cache miss for the whole conversation after it.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import path from "node:path";

import { createExtensionHarness } from "./support/extension-harness.ts";
import { createGoal } from "../extensions/goal-record.ts";
import { goalPromptParts } from "../extensions/prompts/goal-prompts.ts";
import { removeDir, tempDir } from "./support/fs.ts";
import { stabilizationHarness } from "./support/stabilization-utils.ts";
import { mutateSettingsLayer } from "../extensions/settings/mutate.ts";

function toolDefinitions(cwd: string): string[] {
	const h = createExtensionHarness({ cwd, sessionId: "stability" });
	return [...h.tools.values()].map(tool => JSON.stringify({ name: tool.name, description: tool.description, promptSnippet: tool.promptSnippet, promptGuidelines: tool.promptGuidelines, parameters: tool.parameters }));
}

test("tool definitions are the same bytes in every session and stay small", () => {
	const a = tempDir("goal-stable-a-");
	const b = tempDir("goal-stable-b-");
	try {
		const first = toolDefinitions(a);
		const second = toolDefinitions(b);
		assert.deepEqual(second, first, "a second session registered different tool definitions");
		const chars = first.reduce((sum, definition) => sum + definition.length, 0);
		// About 1,900 tokens today, sent with every request. Raise the bound on purpose, not by accident.
		assert.ok(chars <= 8_000, `tool definitions are ${chars} characters (bound 8000)`);
	} finally {
		removeDir(a);
		removeDir(b);
	}
});

function goalWithTasks(count: number) {
	const goal = createGoal({ objective: "Ship the feature.\nSuccess criteria: tests pass.", autoContinue: true, sisyphus: false }, Date.UTC(2026, 8, 1));
	goal.id = "stable-goal";
	goal.taskList = {
		blockCompletion: true,
		proposedAt: "2026-09-01T00:00:00.000Z",
		tasks: Array.from({ length: count }, (_, i) => ({ id: `t${i}`, title: `Task ${i}`, status: i < count / 2 ? "complete" as const : "pending" as const, ...(i < count / 2 ? { evidence: "verified" } : { verificationContract: "check it" }) })),
	};
	return goal;
}

test("the goal policy and task list do not change with the clock, usage or revision", () => {
	const goal = goalWithTasks(10);
	goal.tokenBudget = 5_000_000; // usage is only sent when there is a budget to watch
	const first = goalPromptParts(goal, { maxAutonomousRuns: 5 });
	const later = structuredClone(goal);
	later.updatedAt = "2027-01-01T00:00:00.000Z";
	later.revision = (later.revision ?? 0) + 40;
	later.usage = { ...later.usage, activeSeconds: later.usage.activeSeconds + 7200, tokensUsed: later.usage.tokensUsed + 900_000 };
	if (later.scheduler) later.scheduler = { ...later.scheduler, used: later.scheduler.used + 3 };
	const second = goalPromptParts(later, { maxAutonomousRuns: 5 });
	assert.equal(second.state, first.state);
	assert.equal(second.counters, first.counters);
	assert.notEqual(second.ephemeral, first.ephemeral, "usage belongs in the part that is sent once and never kept");
});

test("the goal policy block and a ten-task list stay within their size budget", () => {
	const parts = goalPromptParts(goalWithTasks(10), { maxAutonomousRuns: 0 });
	// About 650 tokens for the policy and 170 for the list today.
	assert.ok(parts.state.length <= 3_000, `policy block is ${parts.state.length} characters (bound 3000)`);
	assert.ok((parts.counters ?? "").length <= 900, `task list is ${(parts.counters ?? "").length} characters (bound 900)`);
});

test("pausing, resuming and changing tasks never change the advertised tools", async () => {
	const cwd = tempDir("goal-stable-tools-");
	mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
	try {
		const h = createExtensionHarness({ cwd, sessionId: "stability-tools", hasUI: false });
		await h.sessionStart();
		await h.emit("before_agent_start", { systemPrompt: "base", prompt: "go", systemPromptOptions: {} });
		await h.callTool("create_goal", { objective: "Keep the tool list still" });
		const listed = () => JSON.stringify(h.activeTools);
		const start = listed();
		await h.emit("before_agent_start", { systemPrompt: "base", prompt: "go", systemPromptOptions: {} });
		await h.callTool("set_goal_tasks", { tasks: [{ id: "a", title: "First" }], block_completion: false });
		await h.callTool("update_goal_task", { task_id: "a", status: "complete", evidence: "done" });
		await h.callTool("update_goal", { status: "paused", reason: "check" });
		await h.emit("before_agent_start", { systemPrompt: "base", prompt: "go", systemPromptOptions: {} });
		assert.equal(listed(), start, "the active tool list changed");
		assert.ok(h.toolHistory.length <= 1, `the tool list was set ${h.toolHistory.length} times`);
	} finally {
		removeDir(cwd);
	}
});

// A provider that keeps everything it is sent (pi-claude-bridge) cannot take a request-only tail:
// the next request lacks it, so the whole prompt is cached again (#213). Other providers can.
for (const [provider, replays, api] of [[undefined, false, undefined], ["anthropic", false, undefined], ["claude-bridge", true, undefined], ["mistral-bridge", true, undefined], ["openai-codex", true, "openai-codex-responses"], ["openai", false, "openai-responses"]] as const) {
	test(`requests keep a stable prefix on ${provider ?? "an unnamed provider"}${api ? ` (${api})` : ""}${replays ? ", with nothing sent for one request only" : ""}`, async () => {
		const h = stabilizationHarness();
		try {
			await h.start();
			if (provider) h.ctx.model = { provider, id: "sonnet", ...(api ? { api } : {}) };
			mutateSettingsLayer({ scope: "project", cwd: h.cwd, mutation: { op: "set", path: ["maxAutonomousRuns"], value: 20 } });
			mutateSettingsLayer({ scope: "project", cwd: h.cwd, mutation: { op: "set", path: ["showContextUsage"], value: true } });
			h.core.focus.updateFocused({ ...h.core.state.goal!, tokenBudget: 1_000_000 }, h.ctx);
			const base: any[] = [{ role: "user", content: "history", timestamp: 1 }];
			let previous: any[] | undefined;
			for (let turn = 0; turn < 6; turn++) {
				h.ctx.getContextUsage = () => ({ tokens: 100 * (turn + 1), contextWindow: 1000 });
				h.core.state.goal!.usage.tokensUsed += 1234;
				if (turn === 3) h.core.state.goal!.scheduler = { ...h.core.state.goal!.scheduler!, used: 2 };
				const sent = (await h.event("context_with_system", { messages: base })).messages;
				if (previous) {
					// The last message of a request may be request-only, unless the provider keeps what it is sent.
					const kept = replays ? previous.length : previous.length - 1;
					assert.deepEqual(sent.slice(0, kept), previous.slice(0, kept), `request ${turn + 1} must start with request ${turn}`);
				}
				if (replays) assert.doesNotMatch(JSON.stringify(sent), /Goal snapshot|Context snapshot|Next automatic attempt/);
				else assert.match(JSON.stringify(sent.at(-1)), /Goal snapshot/);
				previous = sent;
				base.push({ role: "assistant", content: "work", timestamp: base.length + 1 });
			}
			if (replays) assert.match(JSON.stringify(previous), /Autonomous runs: 2\/20/);
		} finally { await h.cleanup?.(); }
	});
}

// A provider that continues from the last request (Codex over WebSocket) breaks on any request-only
// text, whatever the goal's state: pausing and resuming used to add a recency note at the end (#256).
test("Codex requests have no request-only tail through pause, resume and a budget limit", async () => {
	const h = stabilizationHarness();
	try {
		await h.start();
		h.ctx.model = { provider: "openai-codex", id: "gpt", api: "openai-codex-responses" };
		const base: any[] = [{ role: "user", content: "history", timestamp: 1 }];
		let previous: any[] | undefined;
		let n = 0;
		const request = async () => {
			n++;
			const sent = (await h.event("context_with_system", { messages: base })).messages;
			if (previous) assert.deepEqual(sent.slice(0, previous.length), previous, `a request must start with the one before (request ${n})`);
			previous = sent;
			base.push({ role: "assistant", content: "work", timestamp: base.length + 1 });
		};
		await request();
		for (const status of ["paused", "active", "paused", "active"] as const) {
			h.core.state.goal = { ...h.core.state.goal!, status };
			await request();
			await request();
		}
		h.core.state.goal = { ...h.core.state.goal!, status: "budget_limited", tokenBudget: 10 };
		h.core.runtime.armPostBudgetReminder?.();
		await request();
		await request();
		assert.match(JSON.stringify(previous), /TOKEN BUDGET REACHED/, "the wrap-up reminder was kept, not dropped");
	} finally { await h.cleanup?.(); }
});
