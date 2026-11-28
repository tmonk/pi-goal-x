import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const worker = fileURLToPath(new URL("../support/prefix-lifecycle-sdk-worker.mjs", import.meta.url));

async function run(env: Record<string, string>) {
	const { stdout } = await promisify(execFile)(process.execPath, ["--experimental-strip-types", worker], { timeout: 110000, env: { ...process.env, ...env } });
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
