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
// each run is compared with the same run without the goal extension, and the tool list changes and
// the requests that lose history must be the same. (What Pi itself changes differs between Pi
// versions: 1.10 moved the codemode tool list into the system prompt, and says when an MCP server
// is still connecting. Comparing with the plain run keeps these checks true on every version.)
const cases: Array<{ name: string; args: string[] }> = [
	{ name: "a codemode tool and nothing else", args: ["goal", "none"] },
	{ name: "a tool registered after start (MCP connecting)", args: ["goal", "late-tool"] },
	{ name: "an extension that sets the whole tool list before us", args: ["goal", "owner", "first"] },
	{ name: "a tool found mid-turn (tool_search)", args: ["goal", "discover"] },
	{ name: "an extension that adds findings to the last prompt and after tool results (like pi-lens), loaded before ours", args: ["goal", "lens", "first"] },
	{ name: "an extension that adds a different note at the end of every request (pi-lens without retention), loaded before ours", args: ["goal", "note", "first"] },
	// Pi's own codemode extension, with the goal tools declared next to it.
	{ name: "Pi's codemode extension", args: ["goal", "real-on"] },
	{ name: "Pi's codemode extension and a tool registered mid-session as `codemode` exposure (rewrites the codemode description)", args: ["goal", "real-on-mid"] },
	{ name: "Pi's codemode extension and a tool registered mid-session as `deferred` exposure", args: ["goal", "real-on-mid-deferred"] },
	// Pi's real MCP extension against a stdio server that adds a tool mid-session (list_changed).
	{ name: "Pi's codemode, tool_search and MCP extensions, server tools reached through codemode (the default)", args: ["goal", "mcp-codemode"] },
	{ name: "the same MCP server with `direct` exposure (its new tool is declared, so the list grows)", args: ["goal", "mcp-direct"] },
	{ name: "the same MCP server with `deferred` exposure", args: ["goal", "mcp-deferred"] },
];

// Each case runs in its own process, so they run side by side.
describe("codemode and the request prefix", { concurrency: true }, () => {
	for (const { name, args } of cases) {
		test(`real SDK, goal active then paused and resumed, with ${name}: we add no cache break`, { timeout: 120000 }, async () => {
			const [report, plain] = await Promise.all([run(...args), run("plain", ...args.slice(1))]);
			assert.ok(report.length >= 9, `only ${report.length} requests`);
			const changes = (rows: Row[]) => ({ tools: rows.filter(row => row.toolsChanged).map(row => row.request), lost: rows.filter(row => row.lostFrom !== null).map(row => row.request) });
			assert.deepEqual(changes(report), changes(plain), "the goal run changes or loses history exactly where the same run without a goal does");
		});
	}

	test("real SDK: a tool description rewritten after each call breaks the cache with or without a goal", { timeout: 120000 }, async () => {
		const [withGoal, without] = await Promise.all([run("goal", "description"), run("plain", "description")]);
		assert.ok(without.some(row => row.toolsChanged), "the plain run shows the break, so it is not ours");
		assert.ok(withGoal.some(row => row.toolsChanged));
	});
});
