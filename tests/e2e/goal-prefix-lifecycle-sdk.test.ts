import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const support = (name: string) => fileURLToPath(new URL(`../support/${name}`, import.meta.url));

async function run(env: Record<string, string>, worker = support("prefix-lifecycle-sdk-worker.mjs"), args: string[] = []) {
	const { stdout } = await promisify(execFile)(process.execPath, ["--experimental-strip-types", worker, ...args], { timeout: 110000, env: { ...process.env, ...env } });
	return JSON.parse(stdout.trim().split("\n").at(-1)!);
}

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

// Random walks: aborts, provider errors, steering, model switches, compaction, tree moves and restarts.
// Seed 9 also runs another extension that edits the newest message. Failures name the seed to replay with
// `node --experimental-strip-types tests/support/prefix-fuzz-sdk-worker.mjs <seed> 25`.
for (const seed of [4, 9]) {
	test(`real SDK, random walk with seed ${seed}: every request starts with the one before`, { timeout: 120000 }, async () => {
		const result = await run({}, support("prefix-fuzz-sdk-worker.mjs"), [String(seed), "25"]);
		assert.equal(result.passed, true);
		assert.ok(result.checked >= 10);
	});
}

// The same walk against a mock of Anthropic's cache (tests/support/mock-anthropic-cache.mjs): it applies the real
// rules (breakpoints, 20-block lookback, minimum size, TTL) and the worker checks the cache_read_input_tokens it reports.
for (const seed of [4, 9]) {
	test(`real SDK against the Anthropic cache model, seed ${seed}: what one request cached the next one reads`, { timeout: 120000 }, async () => {
		const result = await run({ API: "anthropic" }, support("prefix-fuzz-sdk-worker.mjs"), [String(seed), "25"]);
		assert.equal(result.passed, true);
		assert.equal(result.api, "anthropic");
		assert.ok(result.checked >= 10);
	});
}

test("real SDK, two sessions in one process keep their own prefixes", { timeout: 120000 }, async () => {
	const result = await run({}, support("prefix-two-sessions-sdk-worker.mjs"), ["3"]);
	assert.equal(result.passed, true);
	assert.ok(result.checked >= 8);
});
