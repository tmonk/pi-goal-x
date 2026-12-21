/**
 * Every API Pi can send a request with has a caching rule (tests/support/cache-rules.ts), and every
 * shape of goal request has to keep the rule of every API. A request is one real `context_with_system`
 * pass through the extension. Where a provider continues from the request before (Codex, claude-bridge),
 * nothing may end a request that the next one drops; where it reads a prefix, only the last message may.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

import { stabilizationHarness } from "./support/stabilization-utils.ts";
import { API_RULES, EXTERNAL_PROVIDER_RULES, assertRule, modelConfigs, type ModelConfig } from "./support/cache-rules.ts";
import { mutateSettingsLayer } from "../extensions/settings/mutate.ts";
import { setActiveDraft, clearGoalDrafting } from "../extensions/goal-drafting.ts";

const piAiDist = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "node_modules", "@earendil-works", "pi-ai", "dist");

test("every API in the installed Pi has a caching rule", () => {
	const types = readFileSync(path.join(piAiDist, "types.d.ts"), "utf8");
	const known = /export type KnownApi = ([^;]+);/.exec(types)?.[1]?.match(/"([^"]+)"/g)?.map(name => name.slice(1, -1));
	assert.ok(known?.length, "could not read KnownApi from Pi's types");
	assert.deepEqual([...known].sort(), Object.keys(API_RULES).sort(), "Pi's API list and tests/support/cache-rules.ts differ: classify the new API (or drop the old one)");
});

test("an API that sends a continuation id is classified as a continuation", () => {
	const apiDir = path.join(piAiDist, "api");
	const continuing: string[] = [];
	for (const file of readdirSync(apiDir)) {
		if (!file.endsWith(".js") || file.endsWith(".lazy.js")) continue;
		if (/previous_response_id|previous_interaction_id|previousResponseId/.test(readFileSync(path.join(apiDir, file), "utf8"))) continuing.push(file.slice(0, -3));
	}
	assert.ok(continuing.includes("openai-codex-responses"), "the scan no longer finds Codex's continuation, so it cannot be trusted");
	for (const api of continuing) assert.equal(API_RULES[api], "continuation", `${api} continues from the request before but is classified as a prefix cache`);
	for (const [api, rule] of Object.entries(API_RULES)) if (rule === "continuation") assert.ok(continuing.includes(api), `${api} is classified as a continuation but Pi no longer sends a continuation id`);
});

type Harness = ReturnType<typeof stabilizationHarness>;
interface Runner { h: Harness; request: (what: string, tool?: boolean) => Promise<void> }

function runner(h: Harness, config: ModelConfig, shape: string): Runner {
	const base: any[] = [{ role: "user", content: "history", timestamp: 1 }];
	let previous: any[] | undefined;
	let n = 0;
	return {
		h,
		async request(what, tool = false) {
			n++;
			const sent = (await h.event("context_with_system", { messages: base })).messages as any[];
			if (previous) assertRule(config.rule, previous, sent, `${config.name}, ${shape}, request ${n} (${what})`);
			previous = sent;
			if (tool) base.push({ role: "assistant", content: [{ type: "toolCall", id: `c${n}`, name: "read", arguments: {} }], timestamp: base.length + 1 }, { role: "toolResult", toolCallId: `c${n}`, content: "ok", timestamp: base.length + 2 });
			base.push({ role: "assistant", content: "work", timestamp: base.length + 1 }, { role: "user", content: `next ${n}`, timestamp: base.length + 2 });
		},
	};
}

const setting = (h: Harness, key: string, value: unknown) => mutateSettingsLayer({ scope: "project", cwd: h.cwd, mutation: { op: "set", path: [key], value } });
const update = (h: Harness, change: Record<string, unknown>) => { h.core.state.goal = { ...h.core.state.goal!, ...change } as any; };
const steady = async (r: Runner, count = 3) => { for (let i = 0; i < count; i++) await r.request("steady", i === 1); };

/** The shapes of goal request: each one is a way the text sent with a goal changes between requests. */
const SHAPES: Record<string, (r: Runner) => Promise<void>> = {
	"goal start and steady turns with every counter on": async r => {
		setting(r.h, "maxAutonomousRuns", 20); setting(r.h, "showContextUsage", true); setting(r.h, "showAutonomousRuns", true);
		update(r.h, { tokenBudget: 1_000_000, autoContinue: true });
		await steady(r, 5);
		update(r.h, { usage: { tokensUsed: 5000, activeSeconds: 90 } });
		await steady(r, 2);
	},
	"task list changes": async r => {
		const tasks = (count: number) => ({ blockCompletion: true, proposedAt: "2026-12-14T00:00:00.000Z", tasks: Array.from({ length: count }, (_, i) => ({ id: `t${i}`, title: `Task ${i}`, status: i === 0 ? "complete" as const : "pending" as const, ...(i === 0 ? { evidence: "done" } : {}) })) });
		await steady(r, 2);
		for (const count of [2, 3, 3, 5]) { update(r.h, { taskList: tasks(count) }); await steady(r, 2); }
		update(r.h, { taskList: undefined });
		await steady(r, 2);
	},
	"pause and resume, several times": async r => {
		await steady(r, 2);
		for (const status of ["paused", "active", "paused", "paused", "active", "active"]) { update(r.h, { status, ...(status === "paused" ? { stopReason: "user" } : {}) }); await steady(r, 2); }
	},
	"blocked by the agent": async r => {
		await steady(r, 2);
		update(r.h, { status: "blocked", pauseReason: "needs a decision" });
		await steady(r, 2);
		update(r.h, { status: "active", pauseReason: undefined });
		await steady(r, 2);
	},
	"token budget wrap-up, then a raised budget": async r => {
		setting(r.h, "showContextUsage", true);
		update(r.h, { tokenBudget: 1000 });
		await steady(r, 2);
		update(r.h, { status: "budget_limited", usage: { tokensUsed: 1200, activeSeconds: 60 } });
		r.h.core.runtime.armPostBudgetReminder();
		await steady(r, 3);
		update(r.h, { status: "active", tokenBudget: 5000 });
		await steady(r, 2);
	},
	"stall note": async r => {
		setting(r.h, "stallTimeoutMinutes", 1);
		update(r.h, { autoContinue: true });
		await steady(r, 2);
		(r.h.core.watch as any).lastActivityAt = 0;
		await steady(r, 3);
	},
	"note after compaction": async r => {
		await steady(r, 2);
		r.h.core.runtime.armPostCompactReminder();
		await steady(r, 3);
	},
	"auditor rejection": async r => {
		await steady(r, 2);
		const goalId = r.h.core.state.goal!.id;
		r.h.core.goalService.appendEvents(r.h.ctx, [
			{ type: "completion_requested", goalId, at: new Date().toISOString() },
			{ type: "audit_result", auditId: "a1", goalId, verdict: "disapproved", report: "The tests were not run.", at: new Date().toISOString() },
		] as any, { immediate: true });
		await steady(r, 3);
	},
	"drafting a goal": async r => {
		await steady(r, 2);
		setActiveDraft(r.h.core as any, { mode: "goal", originalTopic: "a new goal", startedAt: new Date().toISOString(), auditorEnabled: false });
		await steady(r, 3);
		clearGoalDrafting(r.h.core as any, r.h.ctx);
		await steady(r, 2);
	},
	"goal complete, then no goal": async r => {
		await steady(r, 2);
		update(r.h, { status: "complete" });
		await steady(r, 2);
		r.h.core.state.goal = null as any;
		await steady(r, 2);
	},
};

for (const config of modelConfigs()) {
	for (const [shape, run] of Object.entries(SHAPES)) {
		test(`${config.name} (${config.rule}): ${shape}`, async () => {
			const h = stabilizationHarness();
			try {
				await h.start();
				if (config.model) h.ctx.model = config.model;
				await run(runner(h, config, shape));
			} finally { await h.cleanup?.(); }
		});
	}
}

test("the classification covers the providers outside Pi that replay history", () => {
	assert.equal(EXTERNAL_PROVIDER_RULES["claude-bridge"], "continuation");
});

// ── the extensibility settings never touch the request ──────────────────────

import { startFixture } from "./support/extensibility-fixture.ts";

const EVERY_EXTENSIBILITY_SETTING = (module: string, log: string) => ({
	module: [module], hooks: { goal_paused: "true", task_complete: "true" }, sinks: { jsonl: log },
	verify: ["node -e \"process.exit(0)\""], schedule: { quietHours: "01:00-01:30", pauseAtBudgetPercent: 95 },
	profiles: { quick: { maxGoalMinutes: 30, draftStyle: "propose" as const, verify: ["node -e \"process.exit(0)\""] } }, profile: "quick",
});

test("every extensibility setting on: the request and the tool definitions are exactly the plain ones", async () => {
	const base: any[] = [{ role: "user", content: "history", timestamp: 1 }];
	const requests = async (f: Awaited<ReturnType<typeof startFixture>>) => {
		const out: unknown[] = [];
		for (let i = 0; i < 3; i++) out.push(await (f.h.handlers.get("context_with_system") as any)({ messages: base }, f.h.ctx));
		return JSON.stringify(out);
	};
	const toolsOf = (f: Awaited<ReturnType<typeof startFixture>>) => JSON.stringify([...f.h.tools.values()].map((tool: any) => [tool.name, tool.description, tool.parameters, tool.promptSnippet, tool.promptGuidelines]));
	const plain = await startFixture({ tasks: true });
	let plainRequests: string; let plainTools: string; let goalId: string;
	try { plainRequests = await requests(plain); plainTools = toolsOf(plain); goalId = plain.h.core.state.goal!.id; } finally { plain.cleanup(); }
	assert.match(plainRequests, /Extensibility test/, "the request carries the goal, so the comparison means something");
	const loud = await startFixture({ tasks: true });
	try {
		const module = loud.file("all.mjs", `export function beforeComplete() {}\nexport function beforeTaskStart() {}\nexport function onAuditResult() {}\nexport function onEvent() {}`);
		loud.settings("global", EVERY_EXTENSIBILITY_SETTING(module, path.join(loud.agent, "log.jsonl")));
		await loud.h.handlers.get("session_start")?.({ reason: "reload" }, loud.h.ctx);
		const norm = (text: string, id: string) => text.split(id).join("GOAL").replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, "TIME");
		assert.equal(norm(await requests(loud), loud.h.core.state.goal!.id), norm(plainRequests, goalId), "the request is the same");
		assert.equal(toolsOf(loud), plainTools, "the tool definitions are the same");
	} finally { loud.cleanup(); }
});
