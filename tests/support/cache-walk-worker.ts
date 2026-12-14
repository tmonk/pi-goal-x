/** One thread of tests/goal-cache-provider-fuzz.test.ts: runs its share of (provider, seed) walks and reports the failures. */
import { parentPort, workerData } from "node:worker_threads";
import { runWalk } from "./cache-walk.ts";

const { jobs, steps } = workerData as { jobs: Array<[string, number]>; steps: number };
const failures: string[] = [];
for (const [provider, seed] of jobs) {
	try { runWalk(provider, seed, steps); } catch (error) { failures.push(`${provider} seed ${seed}: ${(error as Error).message}`); }
}
parentPort!.postMessage({ walks: jobs.length, failures });
