/**
 * Long random walks through every provider's cache model (see tests/support/cache-walk.ts), spread over
 * the machine's cores. Scale up locally with FUZZ_FROM, FUZZ_TO (seed range), FUZZ_STEPS and FUZZ_PROVIDER;
 * a failure prints the seed, the replay command and the shortest operation list that still fails.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { availableParallelism } from "node:os";
import { Worker } from "node:worker_threads";
import { PROVIDER_NAMES } from "./support/cache-walk.ts";

const FROM = Number(process.env.FUZZ_FROM ?? 1);
const TO = Number(process.env.FUZZ_TO ?? 32);
const STEPS = Number(process.env.FUZZ_STEPS ?? 60);
const only = process.env.FUZZ_PROVIDER;

test(`cache walks, seeds ${FROM}-${TO}, ${STEPS} steps, on every provider's model`, async () => {
	const jobs: Array<[string, number]> = [];
	for (let seed = FROM; seed <= TO; seed++) for (const provider of PROVIDER_NAMES) if (!only || provider === only) jobs.push([provider, seed]);
	const threads = Math.max(1, Math.min(availableParallelism(), 8, jobs.length));
	const shares = Array.from({ length: threads }, (_, i) => jobs.filter((_, j) => j % threads === i));
	const results = await Promise.all(shares.map(share => new Promise<{ walks: number; failures: string[] }>((resolve, reject) => {
		const worker = new Worker(new URL("./support/cache-walk-worker.ts", import.meta.url), { workerData: { jobs: share, steps: STEPS } });
		worker.once("message", resolve);
		worker.once("error", reject);
	})));
	assert.equal(results.reduce((sum, result) => sum + result.walks, 0), jobs.length);
	assert.deepEqual(results.flatMap(result => result.failures), []);
});
