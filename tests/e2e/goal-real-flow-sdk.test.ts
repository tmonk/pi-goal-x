/**
 * The real auditor and the real Oracle, run through the real Pi SDK against a mock provider, with a
 * probe extension that child sessions load. The unit tests replace the child session with a stub, so
 * they cannot see what a real one costs or leaves behind (#203, #205). Two rules must hold:
 *   - every request the goal causes is in its token usage, whatever the outcome;
 *   - every extension a child session starts is shut down.
 */
import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const worker = fileURLToPath(new URL("../support/real-flow-sdk-worker.mjs", import.meta.url));

const SCENARIOS = {
	complete: "completed through the auditor",
	blocked: "blocked after the Oracle says a human is needed",
	advice: "kept active by Oracle advice",
	silent: "kept active when the Oracle gives no advice",
};

// Each test runs its own worker process, so they run side by side.
describe("real SDK: auditor and Oracle flows", { concurrency: true }, () => {
	for (const [scenario, what] of Object.entries(SCENARIOS)) {
		test(`real SDK: a goal ${what} counts every request and shuts down its child extensions`, { timeout: 30000 }, async () => {
			const { NODE_TEST_CONTEXT: _dropped, ...env } = process.env;
			const { stdout } = await promisify(execFile)(process.execPath, ["--experimental-strip-types", worker, scenario], { env, timeout: 25000 });
			const result = JSON.parse(stdout.trim().split("\n").at(-1)!);
			assert.equal(result.counted, result.expected, `tokens counted for requests ${result.kinds.join(", ")}`);
			assert.ok(result.starts >= 1, "the child session started the probe extension");
			assert.equal(result.shutdowns, result.starts, "every extension a child session started was shut down");
		});
	}
});
