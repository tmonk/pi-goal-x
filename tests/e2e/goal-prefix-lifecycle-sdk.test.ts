import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const support = (name: string) => fileURLToPath(new URL(`../support/${name}`, import.meta.url));

async function run(env: Record<string, string>, worker = support("prefix-lifecycle-sdk-worker.mjs"), args: string[] = []) {
	const { stdout } = await promisify(execFile)(process.execPath, ["--experimental-strip-types", worker, ...args], { timeout: 110000, env: { ...process.env, ...env } });
	return JSON.parse(stdout.trim().split("\n").at(-1)!);
}

// Each test starts its own worker processes with their own folder and port, so they run side by side.
describe("prefix lifecycle with the real SDK", { concurrency: true }, () => {
	test("real SDK, OpenAI-style: a goal's whole life keeps every request a prefix of the next", { timeout: 120000 }, async () => {
		const result = await run({ API: "openai" });
		assert.equal(result.passed, true);
		assert.equal(result.breaks, 0);
		assert.ok(result.requests >= 10);
	});

	test("real SDK, Anthropic with thinking blocks: cache breakpoints stay on reusable blocks", { timeout: 120000 }, async () => {
		const result = await run({ API: "anthropic", THINK: "1" });
		assert.equal(result.passed, true);
		assert.ok(result.worstMissedBlocks <= 8, `a request missed ${result.worstMissedBlocks} blocks`);
	});

	test("real SDK: another extension editing the newest message each request does not move the goal blocks", { timeout: 120000 }, async () => {
		const result = await run({ API: "openai", DECORATE: "1" });
		assert.equal(result.passed, true);
		assert.ok(result.moves <= 2, `the goal blocks moved ${result.moves} times`);
	});

	// Random walks: goals, pauses, tasks, tool loops, steering, aborts, provider errors, model switches, compaction, tree moves,
	// restarts, token budgets, stall notes and completion audits, in real Pi sessions against local servers. No model, account or
	// credit is used. Each API gets one process that walks all the seeds one after another (start-up is paid once, and the worker
	// waits for the session to go quiet instead of sleeping), and the processes run side by side.
	//
	// What each walk checks, per request:
	// - it starts with the one before, except after the few things that rewrite the history on purpose;
	// - "anthropic" runs against a model of Anthropic's cache (tests/support/mock-anthropic-cache.mjs: breakpoints, 20-block
	//   lookback, minimum size, TTL) and each request must read what the one before cached;
	// - "openai", "google" also run the prefix cache models of OpenAI-style and Gemini;
	// - "codex" is Pi's Codex provider over SSE and "codex-ws" over its real WebSocket, against a server that speaks its protocol
	//   (tests/support/codex-ws-server.mjs). Codex continues only while a request starts with the whole request before plus its
	//   reply, so there every request is kept in full, and Pi itself must not have to send the whole conversation again (#256);
	// - the completion auditor is scripted (read, ls, bash, then a verdict), so each audit is a multi-step tool loop of its own.
	//
	// Scale up with PI_GOAL_FUZZ_SEEDS (e.g. "1-300") and PI_GOAL_FUZZ_STEPS. A failure names the seed and the operations so far;
	// replay it with `API=<api> node --experimental-strip-types tests/support/prefix-fuzz-sdk-worker.mjs <seed> <steps>`.
	const SEEDS = process.env.PI_GOAL_FUZZ_SEEDS ?? "1-8";
	const STEPS = process.env.PI_GOAL_FUZZ_STEPS ?? "45";
	const only = process.env.PI_GOAL_FUZZ_API;
	for (const api of ["openai", "anthropic", "google", "codex", "codex-ws"].filter(name => !only || name === only)) {
		test(`real SDK, random walks on ${api}: every request keeps the one before it, in the goal session and in audits`, { timeout: 280000 }, async () => {
			const results = [await run({ API: api }, support("prefix-fuzz-sdk-worker.mjs"), [SEEDS, STEPS])].flat();
			const sum = (key: string) => results.reduce((total, result) => total + (result[key] ?? 0), 0);
			for (const result of results) { assert.equal(result.passed, true); assert.equal(result.api, api); }
			assert.ok(sum("checked") >= results.length * 10, `only ${sum("checked")} requests were compared in ${results.length} walks`);
			assert.ok(sum("audits") >= 1 && sum("auditChecked") >= 3, `${sum("audits")} audits, ${sum("auditChecked")} audit requests compared`);
			if (api === "codex-ws") assert.ok(sum("continued") >= results.length * 10, `only ${sum("continued")} requests continued over the socket`);
		});
	}

	// Long walks cross the limit of twelve retained policy blocks, where the extension drops them all once on purpose. The walk
	// only lets that happen when the extension itself reports a size-limit reset, so a break from any other cause still fails.
	for (const api of ["openai", "codex-ws"].filter(name => !only || name === only)) {
		test(`real SDK, a walk past the policy block limit on ${api}: the size-limit reset happens, once at a time, and nothing else breaks`, { timeout: 280000 }, async () => {
			const results = [await run({ API: api }, support("prefix-fuzz-sdk-worker.mjs"), ["64", "50"])].flat();
			for (const result of results) assert.equal(result.passed, true);
			assert.ok(results.some(result => result.sizeResets >= 1), "no walk reached the size limit");
			assert.ok(results.every(result => result.sizeResets <= 3), "the blocks were dropped too often");
		});
	}

	test("real SDK, two sessions in one process keep their own prefixes", { timeout: 120000 }, async () => {
		const result = await run({}, support("prefix-two-sessions-sdk-worker.mjs"), ["3"]);
		assert.equal(result.passed, true);
		assert.ok(result.checked >= 8);
	});
});
