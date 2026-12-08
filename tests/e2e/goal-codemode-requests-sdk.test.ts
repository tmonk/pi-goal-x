import test, { describe } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";

const worker = fileURLToPath(new URL("../support/codemode-sdk-worker.mjs", import.meta.url));

type Row = { request: number; toolsChanged: boolean; lostFrom: number | null };
async function run(...args: string[]): Promise<Row[]> {
	const { stdout } = await promisify(execFile)(process.execPath, ["--experimental-strip-types", worker, ...args], { timeout: 110000 });
	return (JSON.parse(stdout.slice(stdout.indexOf("{"))) as { report: Row[] }).report;
}

// Issue #187, second report: misses right after `codemode` calls. A second extension that
// adds tools after start, finds one mid-turn, or owns the tool list changes the request on its
// own. These runs check that, with a goal active, paused and resumed, we add no change of our own:
// the tool list changes only where the other extension changed it, and no request loses history.
const cases: Array<{ name: string; args: string[]; toolChanges: number }> = [
	{ name: "a codemode tool and nothing else", args: ["goal", "none"], toolChanges: 0 },
	{ name: "a tool registered after start (MCP connecting)", args: ["goal", "late-tool"], toolChanges: 0 },
	{ name: "an extension that sets the whole tool list before us", args: ["goal", "owner", "first"], toolChanges: 0 },
	{ name: "a tool found mid-turn (tool_search)", args: ["goal", "discover"], toolChanges: 1 },
	{ name: "an extension that adds findings to the last prompt and after tool results (like pi-lens), loaded before ours", args: ["goal", "lens", "first"], toolChanges: 0 },
	{ name: "an extension that adds a different note at the end of every request (pi-lens without retention), loaded before ours", args: ["goal", "note", "first"], toolChanges: 0 },
	// Pi's own codemode extension, with the goal tools declared next to it.
	{ name: "Pi's codemode extension", args: ["goal", "real-on"], toolChanges: 0 },
	{ name: "Pi's codemode extension and a tool registered mid-session as `codemode` exposure (rewrites the codemode description)", args: ["goal", "real-on-mid"], toolChanges: 1 },
	{ name: "Pi's codemode extension and a tool registered mid-session as `deferred` exposure", args: ["goal", "real-on-mid-deferred"], toolChanges: 0 },
	// Pi's real MCP extension against a stdio server that adds a tool mid-session (list_changed).
	{ name: "Pi's codemode, tool_search and MCP extensions, server tools reached through codemode (the default)", args: ["goal", "mcp-codemode"], toolChanges: 0 },
	{ name: "the same MCP server with `direct` exposure (its new tool is declared, so the list grows)", args: ["goal", "mcp-direct"], toolChanges: 1 },
	{ name: "the same MCP server with `deferred` exposure", args: ["goal", "mcp-deferred"], toolChanges: 0 },
];

// Each case runs in its own process, so they run side by side.
describe("codemode and the request prefix", { concurrency: true }, () => {
	for (const { name, args, toolChanges } of cases) {
		test(`real SDK, goal active then paused and resumed, with ${name}: we add no cache break`, { timeout: 120000 }, async () => {
			const report = await run(...args);
			assert.ok(report.length >= 9, `only ${report.length} requests`);
			assert.deepEqual(report.filter(row => row.lostFrom !== null).map(row => row.request), [], "a request lost history from the one before");
			assert.equal(report.filter(row => row.toolsChanged).length, toolChanges, "tool list changes");
		});
	}

	test("real SDK: a tool description rewritten after each call breaks the cache with or without a goal", { timeout: 120000 }, async () => {
		const [withGoal, without] = await Promise.all([run("goal", "description"), run("plain", "description")]);
		assert.ok(without.some(row => row.toolsChanged), "the plain run shows the break, so it is not ours");
		assert.ok(withGoal.some(row => row.toolsChanged));
	});
});
