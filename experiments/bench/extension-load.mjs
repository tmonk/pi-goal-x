/**
 * Extension load time: how long pi takes to load extensions/goal.ts.
 *
 * Each sample runs in a fresh node process. The child loads pi's own modules
 * first (pi has them loaded before any extension), warms jiti with an empty
 * extension, then times pi's real extension loader on goal.ts. So the number is
 * what this package adds to pi's startup, not what pi costs by itself.
 *
 *   npm run bench:load            # prints p50/min/max over 9 fresh processes
 *   npm run bench:load -- --cold  # compile every file, as on the first start after an install
 *   npm run bench:load -- --json  # machine-readable
 */
import { spawnSync } from "node:child_process";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(fileURLToPath(new URL("../..", import.meta.url)));
const host = path.join(root, "node_modules", "@earendil-works");

async function child() {
	await import(path.join(host, "pi-coding-agent/dist/index.js"));
	await import(path.join(host, "pi-tui/dist/index.js"));
	const { loadExtensions } = await import(path.join(host, "pi-coding-agent/dist/core/extensions/loader.js"));
	const empty = path.join(mkdtempSync(path.join(tmpdir(), "load-bench-")), "empty.ts");
	writeFileSync(empty, "export default function () {}\n");
	await loadExtensions([empty], process.cwd());
	const start = performance.now();
	const result = await loadExtensions([path.resolve(root, process.env.BENCH_EXTENSION || "extensions/goal.ts")], process.cwd());
	const ms = performance.now() - start;
	if (result.errors?.length || result.extensions?.length !== 1) throw new Error(JSON.stringify(result.errors));
	// session_start in a project with no goal: the cost that load alone would hide.
	const dir = mkdtempSync(path.join(tmpdir(), "load-bench-project-"));
	const ctx = {
		cwd: dir, hasUI: false, sessionManager: { getBranch: () => [], getSessionId: () => "bench" },
		ui: { notify() {}, setStatus() {}, setWidget() {}, onTerminalInput: () => () => {} },
	};
	const started = performance.now();
	for (const handler of result.extensions[0].handlers.get("session_start") ?? []) await handler({ reason: "startup" }, ctx);
	console.log(JSON.stringify({ load: ms, sessionStart: performance.now() - started }));
}

if (process.argv[2] === "--child") {
	await child();
} else {
	const cold = process.argv.includes("--cold");
	const runs = cold ? 5 : 9;
	const samples = [];
	for (let i = 0; i < runs; i++) {
		const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), "--child"], { encoding: "utf8", cwd: tmpdir(), env: cold ? { ...process.env, JITI_FS_CACHE: "false" } : process.env });
		if (r.status !== 0) throw new Error(r.stderr || "child failed");
		samples.push(JSON.parse(r.stdout.trim().split("\n").pop()));
	}
	const p50 = (key) => samples.map(sample => sample[key]).sort((x, y) => x - y)[Math.floor(runs / 2)];
	const round = (n) => Math.round(n * 10) / 10;
	const out = { load: round(p50("load")), sessionStart: round(p50("sessionStart")), min: round(Math.min(...samples.map(sample => sample.load))), max: round(Math.max(...samples.map(sample => sample.load))) };
	console.log(process.argv.includes("--json") ? JSON.stringify(out) : `extension load (${cold ? "cold jiti cache" : "warm"}, fresh process, ${runs} runs): p50 ${out.load}ms (min ${out.min}, max ${out.max}); session_start with no goal p50 ${out.sessionStart}ms`);
}
