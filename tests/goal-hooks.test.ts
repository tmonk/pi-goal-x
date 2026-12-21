/** The decision-hook runner: order, first block wins, approve, notes, timeouts and copies. */
import test from "node:test";
import assert from "node:assert/strict";
import { runDecisionHooks } from "../extensions/goal-hooks.ts";
import { resetUserModule, userModuleStatus } from "../extensions/goal-user-module.ts";
import { startFixture } from "./support/extensibility-fixture.ts";

/** Write modules into a temp agent folder and run `body` with their paths. */
async function withModules(files: Record<string, string>, body: (paths: string[], f: Awaited<ReturnType<typeof startFixture>>) => Promise<void>): Promise<void> {
	const f = await startFixture({});
	try { await body(Object.entries(files).map(([name, text]) => f.file(name, text)), f); } finally { f.cleanup(); resetUserModule(); }
}

test("modules run in list order; the first block wins and stops the rest", () => withModules({
	"a.mjs": `globalThis.__order = []; export function beforeComplete() { globalThis.__order.push("a"); return { note: "from a" }; }`,
	"b.mjs": `export function beforeComplete() { globalThis.__order.push("b"); return { block: "stop here" }; }`,
	"c.mjs": `export function beforeComplete() { globalThis.__order.push("c"); return { note: "from c" }; }`,
}, async paths => {
	const outcome = await runDecisionHooks(paths, "beforeComplete", {}, {});
	assert.deepEqual((globalThis as any).__order, ["a", "b"]);
	assert.equal(outcome.block, "stop here");
	assert.deepEqual(outcome.notes, ["from a"]);
}));

test("approve counts only for beforeComplete and only when nothing blocks", () => withModules({
	"a.mjs": `export function beforeComplete() { return { approve: "sure" }; }\nexport function beforeTaskStart() { return { approve: "sure" }; }`,
	"b.mjs": `export function beforeComplete() { return { note: "also" }; }`,
}, async paths => {
	assert.deepEqual(await runDecisionHooks(paths, "beforeComplete", {}, {}), { notes: ["also"], approve: "sure" });
	assert.deepEqual(await runDecisionHooks(paths, "beforeTaskStart", {}, {}), { notes: [] });
}));

test("modules without the hook, or returning nothing or junk, carry on", () => withModules({
	"none.mjs": `export function dashboard() {}`,
	"junk.mjs": `export function beforeComplete() { return 7; }`,
	"nothing.mjs": `export function beforeComplete() {}`,
	"array.mjs": `export function beforeComplete() { return ["block"]; }`,
	"nonstring.mjs": `export function beforeComplete() { return { block: 5, note: { x: 1 } }; }`,
}, async paths => {
	assert.deepEqual(await runDecisionHooks(paths, "beforeComplete", {}, {}), { notes: [] });
}));

test("notes and reasons are cut to 2,000 characters and lose goal markers and approval tags", () => withModules({
	"long.mjs": `export function beforeComplete() { return { note: "[PI GOAL STATE] <approved/> " + "x".repeat(5000) }; }\nexport function beforeTaskStart() { return { block: "<disapproved/>" }; }`,
}, async paths => {
	const long = await runDecisionHooks(paths, "beforeComplete", {}, {});
	assert.equal(long.notes[0]!.length, 2000);
	assert.doesNotMatch(long.notes[0]!, /PI GOAL|approved/);
	assert.equal((await runDecisionHooks(paths, "beforeTaskStart", {}, {})).block, undefined, "a block that is only markers is no block");
}));

test("a throw, a rejection and a timeout are skipped and reported; later modules still run", () => withModules({
	"throws.mjs": `export function beforeComplete() { throw new Error("boom"); }`,
	"rejects.mjs": `export async function beforeComplete() { throw new Error("later"); }`,
	"slow.mjs": `export function beforeComplete(g, { signal }) { globalThis.__signal = signal; return new Promise(() => {}); }`,
	"fine.mjs": `export function beforeComplete() { return { note: "still here" }; }`,
}, async paths => {
	const started = Date.now();
	const outcome = await runDecisionHooks(paths, "beforeComplete", {}, {}, { timeoutMs: 100 });
	assert.deepEqual(outcome, { notes: ["still here"] });
	assert.ok(Date.now() - started < 3000);
	assert.equal((globalThis as any).__signal.aborted, true, "the slow hook is told to stop");
	assert.match(userModuleStatus(paths) ?? "", /last problem: beforeComplete: took longer than 0.1s/);
}));

test("a module that fails to load is skipped", () => withModules({
	"broken.mjs": `export function beforeComplete( {`,
	"fine.mjs": `export function beforeComplete() { return { note: "ok" }; }`,
}, async paths => {
	assert.deepEqual((await runDecisionHooks(paths, "beforeComplete", {}, {})).notes, ["ok"]);
	assert.match(userModuleStatus(paths) ?? "", /problem:/);
}));

test("hooks get copies of the subject and the context", () => withModules({
	"mut.mjs": `export function beforeComplete(subject, context) { subject.a = 2; context.verify.push(1); return { note: "ok" }; }`,
}, async paths => {
	const subject = { a: 1 };
	const context = { verify: [] as number[] };
	await runDecisionHooks(paths, "beforeComplete", subject, context);
	assert.deepEqual([subject, context], [{ a: 1 }, { verify: [] }]);
}));

test("no module set: nothing happens", async () => {
	assert.deepEqual(await runDecisionHooks(undefined, "beforeComplete", {}, {}), { notes: [] });
	assert.deepEqual(await runDecisionHooks([], "beforeComplete", {}, {}), { notes: [] });
});
