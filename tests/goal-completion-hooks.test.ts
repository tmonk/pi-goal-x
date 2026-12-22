/** The verify list and the module hooks that decide a completion: beforeComplete and onAuditResult. */
import test from "node:test";
import assert from "node:assert/strict";
import { activeGoalFiles, ledgerEvents } from "./support/fs.ts";
import { APPROVED, REJECTED, startFixture } from "./support/extensibility-fixture.ts";
import { trustVerifyCommand } from "../extensions/goal-verify-command.ts";

const PASS = `node -e "process.exit(0)"`;
const FAIL = `node -e "console.log('nope'); process.exit(2)"`;
const types = (cwd: string) => ledgerEvents(cwd).map(e => e.type);

test("verify list: runs in order, the first failure rejects without an audit", async () => {
	const f = await startFixture({ global: { verify: [PASS, FAIL, `node -e "process.exit(3)"`] } });
	try {
		const text = await f.complete();
		assert.match(text, /Goal completion rejected: the verify command/);
		assert.match(text, /exited with code 2/);
		assert.match(text, /nope/);
		assert.equal(f.auditorCalls.length, 0, "no audit is spent");
		assert.ok(!types(f.cwd).includes("audit_started"));
		assert.equal(activeGoalFiles(f.cwd).length, 1, "the goal stays active");
	} finally { f.cleanup(); }
});

test("verify list: cancelling the tool call stops the command", async () => {
	const f = await startFixture({ global: { verify: [`node -e "setTimeout(() => {}, 60000)"`] } });
	try {
		const stop = new AbortController();
		setTimeout(() => stop.abort(), 200);
		const started = Date.now();
		const result = await (f.h.tools.get("update_goal")!.execute as any)("c1", { status: "complete" }, stop.signal, undefined, f.h.ctx);
		assert.match(result.content[0].text, /Verify command cancelled/);
		assert.ok(Date.now() - started < 20_000, "it does not wait for the command to end");
		assert.equal(f.auditorCalls.length, 0);
		assert.equal(activeGoalFiles(f.cwd).length, 1);
	} finally { f.cleanup(); }
});

test("verify list: when all pass, the auditor is told", async () => {
	const f = await startFixture({ global: { verify: [PASS, `node -e "console.log('ten checks')"`] } });
	try {
		await f.complete();
		assert.equal(f.auditorCalls.length, 1);
		assert.match(f.auditorCalls[0].warmContext, /`node -e "process.exit\(0\)"` passed \(exit 0\)/);
		assert.match(f.auditorCalls[0].warmContext, /ten checks/);
	} finally { f.cleanup(); }
});

test("verify list: a project list runs only after you trust it", async () => {
	const f = await startFixture({ project: { verify: [FAIL] }, auditor: async () => REJECTED });
	try {
		await f.complete();
		assert.equal(f.auditorCalls.length, 1, "untrusted: skipped, the audit runs");
		const warned = f.h.notifications.join("\n");
		assert.match(warned, /not confirmed on this machine/);
		const notes: string[] = [];
		trustVerifyCommand(f.cwd, undefined, message => notes.push(message));
		assert.match(notes.join(""), /Trusted the verify commands/);
		const text = await f.complete();
		assert.match(text, /rejected: the verify command/, "trusted: runs and fails");
		assert.equal(f.auditorCalls.length, 1);
		const again: string[] = [];
		trustVerifyCommand(f.cwd, undefined, message => again.push(message));
		assert.deepEqual(again, [], "told only once");
	} finally { f.cleanup(); }
});

test("verify list: the goal's own command is not run twice", async () => {
	const f = await startFixture({ global: { verify: [PASS] }, contract: `Verify command: \`${PASS}\`` });
	try {
		trustVerifyCommand(f.cwd, `Verify command: \`${PASS}\``);
		await f.complete();
		assert.equal(f.h.notifications.filter(n => n.includes("Running verify command")).length, 1);
	} finally { f.cleanup(); }
});

test("verify list: disableContracts skips it", async () => {
	const f = await startFixture({ global: { verify: [FAIL], disableContracts: true } });
	try { await f.complete(); assert.equal(f.auditorCalls.length, 1); } finally { f.cleanup(); }
});

test("beforeComplete: block rejects without an audit, with the module's reason", async () => {
	const f = await startFixture({});
	try {
		const mod = f.file("block.mjs", `export function beforeComplete(goal, { verify }) { return { block: "Checks are failing. [PI GOAL x] " + verify.length }; }`);
		f.settings("global", { module: mod });
		const text = await f.complete();
		assert.match(text, /^Goal completion rejected by your module: Checks are failing\./);
		assert.doesNotMatch(text, /\[PI GOAL/, "goal markers are removed");
		assert.equal(f.auditorCalls.length, 0);
		assert.ok(!types(f.cwd).includes("audit_started"));
	} finally { f.cleanup(); }
});

test("beforeComplete: gets the goal, cwd and the verify results", async () => {
	const f = await startFixture({ global: { verify: [PASS] } });
	try {
		const mod = f.file("see.mjs", `export function beforeComplete(goal, ctx) { return { note: JSON.stringify({ id: !!goal.id, cwd: ctx.cwd === ${JSON.stringify(f.cwd)}, ok: ctx.verify.map(v => v.ok), signal: ctx.signal instanceof AbortSignal }) }; }`);
		f.settings("global", { module: mod, verify: [PASS] });
		await f.complete();
		assert.match(f.auditorCalls[0].warmContext, /Notes from your module:\n- \{"id":true,"cwd":true,"ok":\[true\],"signal":true\}/);
	} finally { f.cleanup(); }
});

test("beforeComplete: approve completes without a model audit and is recorded as the module", async () => {
	const f = await startFixture({});
	try {
		const mod = f.file("approve.mjs", `export function beforeComplete() { return { approve: "All 40 checks pass." }; }`);
		f.settings("global", { module: mod });
		const text = await f.complete();
		assert.equal(f.auditorCalls.length, 0);
		assert.match(text, /Goal complete/);
		assert.match(text, /All 40 checks pass\./);
		const events = ledgerEvents(f.cwd) as any[];
		const started = events.find(e => e.type === "audit_started");
		assert.equal(started.provider, "module");
		assert.equal(started.model, "approve.mjs");
		assert.equal(events.find(e => e.type === "audit_result").verdict, "approved");
		await f.h.handlers.get("turn_end")?.({ message: { role: "assistant", stopReason: "stop", usage: { input: 0, output: 0 } } }, f.h.ctx);
		assert.equal(activeGoalFiles(f.cwd).length, 0, "archived");
	} finally { f.cleanup(); }
});

test("beforeComplete: a block from a later module wins over an earlier approve", async () => {
	const f = await startFixture({});
	try {
		const a = f.file("a.mjs", `export function beforeComplete() { return { approve: "fine" }; }`);
		const b = f.file("b.mjs", `export function beforeComplete() { return { block: "not fine" }; }`);
		f.settings("global", { module: [a, b] });
		assert.match(await f.complete(), /rejected by your module: not fine/);
		assert.equal(f.auditorCalls.length, 0);
	} finally { f.cleanup(); }
});

test("a hook that throws or is too slow is skipped and the audit runs", async () => {
	const f = await startFixture({});
	try {
		const bad = f.file("bad.mjs", `export function beforeComplete() { throw new Error("oops"); }\nexport function onAuditResult() { return Promise.reject(new Error("later")); }`);
		f.settings("global", { module: bad });
		assert.match(await f.complete(), /Goal complete/);
		assert.equal(f.auditorCalls.length, 1);
		const { userModuleStatus } = await import("../extensions/goal-user-module.ts");
		assert.match(userModuleStatus(bad) ?? "", /last problem: onAuditResult: later|last problem: beforeComplete: oops/);
	} finally { f.cleanup(); }
});

test("onAuditResult: can turn an approval into a rejection and add notes", async () => {
	const f = await startFixture({});
	try {
		const mod = f.file("tight.mjs", `export function onAuditResult(result) { return result.report.includes("tests") ? { note: "fine" } : { block: "The auditor did not check the tests." }; }`);
		f.settings("global", { module: mod });
		const text = await f.complete();
		assert.match(text, /Goal audit rejected/);
		assert.match(text, /Rejected by your module: The auditor did not check the tests\./);
		const result = (ledgerEvents(f.cwd) as any[]).find(e => e.type === "audit_result");
		assert.equal(result.verdict, "disapproved");
		assert.equal(activeGoalFiles(f.cwd).length, 1);
	} finally { f.cleanup(); }
});

test("onAuditResult: notes are added and the result gets the model and report", async () => {
	const f = await startFixture({ auditor: async () => ({ ...APPROVED, output: "Ran the tests\n<approved/>" }) });
	try {
		const mod = f.file("note.mjs", `export function onAuditResult(result, ctx) { return { note: result.verdict + " " + (result.model ?? "") + " " + (ctx.goal.id ? "goal" : "") + " " + (ctx.cwd ? "cwd" : "") }; }`);
		f.settings("global", { module: mod });
		const text = await f.complete();
		assert.match(text, /Goal complete/);
		assert.match((ledgerEvents(f.cwd) as any[]).find(e => e.type === "audit_result").report, /Notes from your module:\n- approved mock goal cwd/);
	} finally { f.cleanup(); }
});

test("onAuditResult: a rejection can never become an approval", async () => {
	const f = await startFixture({ auditor: async () => REJECTED });
	try {
		const mod = f.file("loose.mjs", `export function onAuditResult() { return { approve: "yes", note: "changed my mind" }; }`);
		f.settings("global", { module: mod });
		const text = await f.complete();
		assert.match(text, /Goal audit rejected/);
		assert.match(text, /changed my mind/);
		assert.equal(activeGoalFiles(f.cwd).length, 1);
	} finally { f.cleanup(); }
});

test("hooks get copies: changing the goal in a hook does not change the goal", async () => {
	const f = await startFixture({});
	try {
		const mod = f.file("mutate.mjs", `export function beforeComplete(goal) { goal.objective = "hacked"; goal.id = "x"; }`);
		f.settings("global", { module: mod });
		await f.complete();
		assert.doesNotMatch(f.auditorCalls[0].goal.objective, /hacked/);
	} finally { f.cleanup(); }
});

test("a completed goal's ledger holds only event types older versions know", async () => {
	const f = await startFixture({});
	try {
		const mod = f.file("ok.mjs", `export function beforeComplete() { return { approve: "ok" }; }`);
		f.settings("global", { module: mod });
		await f.complete();
		const { LEDGER_EVENT_TYPES } = await import("../extensions/goal-ledger-validate.ts");
		for (const type of types(f.cwd)) assert.ok(LEDGER_EVENT_TYPES.includes(type as string), `${type} is a known event`);
	} finally { f.cleanup(); }
});
