/** Shell hooks, sinks (jsonl, webhook, markdown) and the module's onEvent with the goal. */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as http from "node:http";
import * as path from "node:path";
import { deliver, limits, outboundStatus } from "../extensions/goal-outbound.ts";
import { startFixture, type Fixture } from "./support/extensibility-fixture.ts";

const event = (type: string, extra: Record<string, unknown> = {}) => ({ type, goalId: "g1", at: "2026-12-21T09:00:00.000Z", ...extra }) as any;
const run = (f: Fixture, events: any[], fresh = false) => deliver(f.h.core as any, f.h.ctx, events, fresh);
const until = async (check: () => boolean, ms = 5000) => { const end = Date.now() + ms; while (!check() && Date.now() < end) await new Promise(r => setTimeout(r, 20)); assert.ok(check(), "timed out waiting"); };
/** A hook command that saves its standard input and PI_GOAL_* variables to `out`. */
const saver = (out: string) => `node -e "let d='';process.stdin.on('data',c=>d+=c).on('end',()=>require('fs').writeFileSync('${out}',JSON.stringify({d,e:process.env.PI_GOAL_EVENT,i:process.env.PI_GOAL_ID,p:process.env.PI_GOAL_PROJECT,cwd:process.cwd()})))"`;

test("a shell hook gets the event on stdin, PI_GOAL_* in the environment, and runs in the project", async () => {
	const f = await startFixture({});
	try {
		const out = path.join(f.agent, "hook-out.json");
		f.settings("global", { hooks: { goal_paused: saver(out) } });
		await run(f, [event("goal_resumed"), event("goal_paused", { reason: "tired" })]);
		await until(() => fs.existsSync(out));
		const got = JSON.parse(fs.readFileSync(out, "utf8"));
		assert.deepEqual(JSON.parse(got.d), event("goal_paused", { reason: "tired" }));
		assert.deepEqual([got.e, got.i, got.p], ["goal_paused", "g1", f.cwd]);
		assert.equal(fs.realpathSync(got.cwd), fs.realpathSync(f.cwd));
	} finally { f.cleanup(); }
});

test("hooks run at most four at once; the rest are dropped and counted", async () => {
	const f = await startFixture({});
	try {
		const before = outboundStatus().dropped;
		f.settings("global", { hooks: { goal_paused: `node -e "setTimeout(()=>{},150)"` } });
		await run(f, Array.from({ length: 7 }, () => event("goal_paused", { reason: "x" })));
		// 3, or 4 while the hook of the test above has not exited yet.
		const over = outboundStatus().dropped - before;
		assert.ok(over === 3 || over === 4, `dropped ${over}`);
		// Poll: how long node takes to start and exit depends on the machine and its load.
		let room = false;
		for (const end = Date.now() + 10_000; !room && Date.now() < end;) {
			await new Promise(r => setTimeout(r, 100));
			const dropped = outboundStatus().dropped;
			await run(f, [event("goal_paused", { reason: "x" })]);
			room = outboundStatus().dropped === dropped;
		}
		assert.ok(room, "room again after they finish");
	} finally { f.cleanup(); }
});

test("a hook that is too slow is killed and reported; one that fails is reported", async () => {
	const f = await startFixture({});
	const prior = limits.hookMs;
	try {
		await run(f, [], true);
		f.settings("global", { hooks: { goal_paused: `node -e "setTimeout(()=>{},60000)"`, goal_resumed: `node -e "console.error('bad'); process.exit(4)"` } });
		// The failing hook gets the normal limit: node alone can take longer than the short one to start.
		// Hooks of the test above may still hold all the places, so ask until each of these gets one.
		const start = async (type: string) => {
			for (let full = true; full;) {
				const dropped = outboundStatus().dropped;
				await run(f, [event(type, { reason: "x" })]);
				full = outboundStatus().dropped > dropped;
				if (full) await new Promise(r => setTimeout(r, 100));
			}
		};
		await start("goal_resumed");
		limits.hookMs = 150;
		await start("goal_paused");
		await until(() => "hooks.goal_paused" in outboundStatus().problems && "hooks.goal_resumed" in outboundStatus().problems);
		assert.match(outboundStatus().problems["hooks.goal_paused"]!, /took longer than 0.15s/);
		assert.match(outboundStatus().problems["hooks.goal_resumed"]!, /exited with code 4: bad/);
	} finally { limits.hookMs = prior; f.cleanup(); }
});

test("a hook for a missing command is reported, never thrown", async () => {
	const f = await startFixture({});
	try {
		f.settings("global", { hooks: { goal_completed: "definitely-not-a-command-xyz" } });
		await run(f, [event("goal_completed")]);
		await until(() => "hooks.goal_completed" in outboundStatus().problems);
	} finally { f.cleanup(); }
});

test("the jsonl sink appends one line per event, with the project", async () => {
	const f = await startFixture({});
	try {
		const log = path.join(f.agent, "logs", "goals.jsonl");
		f.settings("global", { sinks: { jsonl: log } });
		await run(f, [event("goal_paused", { reason: "a" }), event("goal_resumed", { reason: "b" })]);
		await run(f, [event("goal_completed")]);
		const lines = fs.readFileSync(log, "utf8").trim().split("\n").map(line => JSON.parse(line));
		assert.deepEqual(lines.map(l => [l.v, l.project, l.event.type]), [[1, f.cwd, "goal_paused"], [1, f.cwd, "goal_resumed"], [1, f.cwd, "goal_completed"]]);
	} finally { f.cleanup(); }
});

test("a sink that cannot write is reported and the other sinks still run", async () => {
	const f = await startFixture({});
	try {
		const blocked = path.join(f.agent, "blocked");
		fs.writeFileSync(blocked, "a file, not a folder");
		const hookOut = path.join(f.agent, "after.json");
		f.settings("global", { sinks: { jsonl: path.join(blocked, "x.jsonl") }, hooks: { goal_completed: saver(hookOut) } });
		await run(f, [event("goal_completed")]);
		assert.ok("sinks.jsonl" in outboundStatus().problems);
		await until(() => fs.existsSync(hookOut));
	} finally { f.cleanup(); }
});

test("the webhook posts the batch as JSON, and a dead address never throws", async () => {
	const f = await startFixture({});
	const bodies: any[] = [];
	const server = http.createServer((req, res) => { let d = ""; req.on("data", c => d += c).on("end", () => { bodies.push({ method: req.method, type: req.headers["content-type"], body: JSON.parse(d) }); res.end("ok"); }); });
	await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
	const url = `http://127.0.0.1:${(server.address() as any).port}/goal`;
	try {
		f.settings("global", { sinks: { webhook: url } });
		await run(f, [event("goal_paused", { reason: "a" }), event("goal_resumed", { reason: "b" })]);
		await until(() => bodies.length === 1);
		assert.equal(bodies[0].method, "POST");
		assert.equal(bodies[0].type, "application/json");
		assert.deepEqual([bodies[0].body.v, bodies[0].body.project, bodies[0].body.events.map((e: any) => e.type)], [1, f.cwd, ["goal_paused", "goal_resumed"]]);
		await new Promise<void>(resolve => server.close(() => resolve()));
		f.settings("global", { sinks: { webhook: url } });
		await run(f, [event("goal_completed")]);
		await until(() => "sinks.webhook" in outboundStatus().problems);
	} finally { server.closeAllConnections?.(); server.close(); f.cleanup(); }
});

test("the webhook gives up after its time limit", async () => {
	const f = await startFixture({});
	const server = http.createServer(() => { /* never answers */ });
	await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
	const prior = limits.webhookMs;
	try {
		limits.webhookMs = 150;
		f.settings("global", { sinks: { webhook: `http://127.0.0.1:${(server.address() as any).port}/` } });
		await run(f, [], true);
		await run(f, [event("goal_completed")]);
		await until(() => "sinks.webhook" in outboundStatus().problems);
	} finally { limits.webhookMs = prior; server.closeAllConnections?.(); server.close(); f.cleanup(); }
});

test("the markdown sink writes one note when a goal completes, with tasks, the audit and usage", async () => {
	const f = await startFixture({ tasks: true });
	try {
		const notes = path.join(f.agent, "notes");
		f.settings("global", { sinks: { markdown: notes } });
		const goal = f.h.core.state.goal!;
		await (f.h.tools.get("update_goal_task")!.execute as any)("t1", { task_id: "b", status: "complete", evidence: "wrote it" }, undefined, undefined, f.h.ctx);
		await f.complete();
		await f.h.handlers.get("turn_end")?.({ message: { role: "assistant", stopReason: "stop", usage: { input: 0, output: 0 } } }, f.h.ctx);
		await until(() => fs.existsSync(notes) && fs.readdirSync(notes).length === 1);
		const [file] = fs.readdirSync(notes);
		assert.match(file!, new RegExp(`^\\d{4}-\\d{2}-\\d{2}-${goal.id}\\.md$`));
		const text = fs.readFileSync(path.join(notes, file!), "utf8");
		assert.match(text, /^# === Goal ===/);
		assert.match(text, /completed/);
		assert.match(text, /- \[x\] Write it: wrote it/);
		assert.match(text, /- \[ \] Deploy it/);
		assert.match(text, /## Audit \(approved\)/);
		assert.match(text, /All good/);
		assert.match(text, /Used \d+ tokens in \d+ minutes/);
		assert.deepEqual(fs.readdirSync(notes).filter(name => name.endsWith(".tmp")), []);
	} finally { f.cleanup(); }
});

test("the markdown sink ignores events that are not a finished goal", async () => {
	const f = await startFixture({});
	try {
		const notes = path.join(f.agent, "notes2");
		f.settings("global", { sinks: { markdown: notes } });
		await run(f, [event("goal_paused", { reason: "x" }), event("goal_completed"), event("goal_completed", { archivePath: "missing.json" })]);
		assert.equal(fs.existsSync(notes), false);
	} finally { f.cleanup(); }
});

test("a module's onEvent hears every event, and gets the goal only when it asks for a second argument", async () => {
	const f = await startFixture({});
	try {
		const seen = path.join(f.agent, "seen.jsonl");
		const one = f.file("one.mjs", `import fs from "node:fs"; export function onEvent(event) { fs.appendFileSync(${JSON.stringify(seen)}, "one " + event.type + "\\n"); }`);
		const two = f.file("two.mjs", `import fs from "node:fs"; export function onEvent(event, ctx) { fs.appendFileSync(${JSON.stringify(seen)}, "two " + event.type + " " + (ctx && ctx.goal ? ctx.goal.id : "no goal") + "\\n"); }`);
		f.settings("global", { module: [one, two] });
		await run(f, [event("goal_paused", { reason: "x" })], true);
		await until(() => fs.existsSync(seen) && fs.readFileSync(seen, "utf8").trim().split("\n").length === 2);
		const lines = fs.readFileSync(seen, "utf8").trim().split("\n").sort();
		assert.equal(lines[0], "one goal_paused");
		assert.equal(lines[1], `two goal_paused ${f.h.core.state.goal!.id}`);
	} finally { f.cleanup(); }
});

test("nothing is sent when nothing is set, and the ledger listener starts it for real events", async () => {
	const f = await startFixture({});
	try {
		const log = path.join(f.agent, "live.jsonl");
		f.settings("global", { sinks: { jsonl: log } });
		const goalId = f.h.core.state.goal!.id;
		f.h.core.goalService.appendEvents(f.h.ctx, [{ type: "goal_resumed", goalId, reason: "test", at: new Date().toISOString() }] as any, { immediate: true });
		await until(() => fs.existsSync(log));
		assert.match(fs.readFileSync(log, "utf8"), /goal_resumed/);
	} finally { f.cleanup(); }
});

test("events still reach the sinks after the session context has gone stale", async () => {
	const log = "late.jsonl";
	const f = await startFixture({ global: { sinks: { jsonl: log } } });
	const cwd = f.cwd;
	try {
		const goalId = f.h.core.state.goal!.id;
		// What pi does to a context after shutdown or reload, as in a one-shot `pi -p` run.
		Object.defineProperty(f.h.ctx, "cwd", { configurable: true, get() { throw new Error("This extension ctx is stale after session replacement or reload."); } });
		f.h.core.goalService.appendEvents({ cwd }, [{ type: "goal_resumed", goalId, reason: "test", at: new Date().toISOString() }] as any, { immediate: true });
		await until(() => fs.existsSync(path.join(f.agent, log)));
	} finally {
		Object.defineProperty(f.h.ctx, "cwd", { configurable: true, writable: true, value: cwd });
		f.cleanup();
	}
});

test("shutdown waits for a webhook that is still being sent", async () => {
	let received = false;
	const server = http.createServer((request, response) => { request.resume(); setTimeout(() => { received = true; response.end(); }, 200); });
	await new Promise<void>(done => server.listen(0, "127.0.0.1", done));
	const f = await startFixture({ global: { sinks: { webhook: `http://127.0.0.1:${(server.address() as { port: number }).port}/` } } });
	try {
		f.h.core.goalService.appendEvents(f.h.ctx, [{ type: "goal_resumed", goalId: f.h.core.state.goal!.id, reason: "test", at: new Date().toISOString() }] as any, { immediate: true });
		await f.h.handlers.get("session_shutdown")?.({ reason: "quit" }, f.h.ctx);
		assert.ok(received, "the webhook had arrived when shutdown returned");
	} finally { server.closeAllConnections(); server.close(); f.cleanup(); }
});
