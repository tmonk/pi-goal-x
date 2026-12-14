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

	// Random walks: aborts, provider errors, steering, model switches, compaction, tree moves and restarts.
	// Seed 9 also runs another extension that edits the newest message. Failures name the seed to replay with
	// `node --experimental-strip-types tests/support/prefix-fuzz-sdk-worker.mjs <seed> 30` (add API=anthropic for the other mode).
	// Each walk also runs against a mock of Anthropic's cache (tests/support/mock-anthropic-cache.mjs), which applies the
	// real rules (breakpoints, 20-block lookback, minimum size, TTL); the worker checks that each request reads what the one before cached.
	// The walks run side by side so the file stays inside the CI time limit for one check.
	// The "codex" walks use Pi's Codex provider (openai-codex-responses) against a local server. Codex continues from the
	// request before only while a request starts with the whole of it, so there every request must be kept in full (#256).
	test("real SDK, random walks: every request starts with the one before, and the Anthropic cache model reads what was cached", { timeout: 150000 }, async () => {
		const walks = [3, 7].flatMap(seed => [{ seed, api: "openai" }, { seed, api: "anthropic" }, { seed, api: "codex" }]);
		const results = await Promise.all(walks.map(({ seed, api }) => run({ API: api }, support("prefix-fuzz-sdk-worker.mjs"), [String(seed), "30"])));
		for (const [i, result] of results.entries()) {
			assert.equal(result.passed, true, `seed ${walks[i]!.seed} on ${walks[i]!.api}`);
			assert.equal(result.api, walks[i]!.api);
			assert.ok(result.checked >= 5, `only ${result.checked} requests were compared`);
		}
	});

	// Pi's real Codex WebSocket path, against a local server that speaks its protocol (tests/support/codex-ws-server.mjs):
	// after the first request on a connection, Pi sends only new items with a previous_response_id, and only while the
	// request starts with the whole request before plus its reply. The worker fails if Pi has to send everything again.
	// The auditor is scripted: it reads, lists and runs a command, then gives a verdict, so each audit is a tool loop.
	// Seeds 1 and 5 run audits. Nothing here calls a model or needs an account.
	test("real SDK, Codex WebSocket: every request continues from the one before, in the goal session and in audits", { timeout: 150000 }, async () => {
		const results = await Promise.all([1, 5].map(seed => run({ API: "codex-ws" }, support("prefix-fuzz-sdk-worker.mjs"), [String(seed), "45"])));
		for (const result of results) {
			assert.equal(result.passed, true);
			assert.ok(result.continued >= 20, `only ${result.continued} requests continued over the socket`);
			assert.ok(result.audits >= 1 && result.auditChecked >= 3, `${result.audits} audits, ${result.auditChecked} audit requests compared`);
		}
	});

	test("real SDK, scripted auditor tool loops keep each request on OpenAI-style and Anthropic APIs", { timeout: 150000 }, async () => {
		const results = await Promise.all(["openai", "anthropic"].map(api => run({ API: api }, support("prefix-fuzz-sdk-worker.mjs"), ["1", "45"])));
		for (const result of results) {
			assert.equal(result.passed, true);
			assert.ok(result.audits >= 1 && result.auditChecked >= 3, `${result.audits} audits, ${result.auditChecked} audit requests compared`);
		}
	});

	test("real SDK, two sessions in one process keep their own prefixes", { timeout: 120000 }, async () => {
		const result = await run({}, support("prefix-two-sessions-sdk-worker.mjs"), ["3"]);
		assert.equal(result.passed, true);
		assert.ok(result.checked >= 8);
	});
});
