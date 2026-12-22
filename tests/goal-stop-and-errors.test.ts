/**
 * Regressions for stops and failures while a tool call is still running: pause
 * during an Oracle consultation, an aborted turn during an audit, a provider
 * error in a child session, Escape during a verify command, and moving focus
 * away from a goal and back.
 */
import test from "node:test";
import assert from "node:assert/strict";
import * as nodeModule from "node:module";

import { runBlockerOracle } from "../extensions/goal-oracle-run.ts";
import { createGoal } from "../extensions/goal-record.ts";
import { createExtensionHarness, type ExtensionHarnessOptions } from "./support/extension-harness.ts";
import { removeDir, tempDir } from "./support/fs.ts";
import { writeProjectSettings } from "./support/settings.ts";
import { deferred, stabilizationHarness } from "./support/stabilization-utils.ts";

// The child sessions (auditor, Oracle) are loaded on first use. Give them a session each test scripts.
const sdk = `data:text/javascript,${encodeURIComponent(`export * from "${new URL("./stubs/pi-coding-agent.ts", import.meta.url).href}";
export async function createAgentSession(options) { return globalThis.__goalChildSession(options); }`)}`;
nodeModule.registerHooks({ resolve: (specifier, context, next) => specifier === "@earendil-works/pi-coding-agent" ? { url: sdk, shortCircuit: true } : next(specifier, context) });
const scriptChildSession = (create: (options: any) => unknown) => { (globalThis as any).__goalChildSession = create; };

/** A child session whose model request fails: the run ends normally, with the error on its last message. */
function failingSession() {
	let listener: ((event: unknown) => void) | undefined;
	return { session: {
		subscribe: (next: (event: unknown) => void) => { listener = next; return () => {}; },
		prompt: async () => { listener?.({ type: "message_end", message: { role: "assistant", stopReason: "error", errorMessage: "529 overloaded_error", content: [] } }); },
		abort: () => {},
		dispose: () => {},
	} };
}

const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
async function until(done: () => boolean, what: string): Promise<void> {
	for (const end = Date.now() + 10_000; !done(); await sleep(5)) assert.ok(Date.now() < end, `timed out waiting for ${what}`);
}

/** A whole extension session with its own settings and agent folder. */
async function withSession(options: Partial<ExtensionHarnessOptions>, settings: Parameters<typeof writeProjectSettings>[1], run: (h: ReturnType<typeof createExtensionHarness>) => Promise<void>): Promise<void> {
	const cwd = tempDir("goal-stop-");
	const prior = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = `${cwd}/agent`;
	writeProjectSettings(cwd, settings);
	const h = createExtensionHarness({ cwd, ...options });
	try {
		await h.sessionStart();
		await run(h);
	} finally {
		try { await h.emit("session_shutdown"); }
		finally {
			if (prior === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = prior;
			removeDir(cwd);
		}
	}
}

/** Runs the queued checkpoint up to the point where the model calls tools. */
async function startRun(h: ReturnType<typeof createExtensionHarness>): Promise<void> {
	await until(() => h.sentMessages.length > 0, "a checkpoint");
	const message = { ...h.sentMessages.at(-1), role: "custom" };
	await h.emit("before_agent_start", { messageType: "custom", message });
	await h.emit("agent_start");
	await h.emit("message_start", { message });
	await h.emit("turn_start");
}

test("/goal-pause during an Oracle consultation is not overwritten with blocked", async () => {
	const asked = deferred<null>(), answer = deferred<null>();
	scriptChildSession(options => ({ session: { abort() {}, dispose() {}, prompt: async () => {
		asked.resolve(null);
		await answer.promise;
		await options.customTools[0].execute("x", { diagnosis: "needs credentials", alternatives: [{ title: "ask", rationale: "r", steps: ["ask"], expectedEvidence: [] }], recommendedIndex: 0, unresolvedQuestions: [], disposition: "needs_human" });
	} } }));
	await withSession({ ctx: { modelRegistry: { find: () => ({ provider: "p", id: "m" }) } } }, { oracle: { enabled: true, provider: "p", model: "m" } }, async h => {
		await h.runCommand("goal-direct", "Do the thing");
		await startRun(h);
		const blocked = h.callTool("update_goal", { status: "blocked", reason: "no credentials" });
		await asked.promise;
		await h.runCommand("goal-pause");
		assert.equal(h.core.state.goal?.status, "paused");
		answer.resolve(null);
		assert.match((await blocked).content[0].text, /not marked blocked/);
		assert.equal(h.core.state.goal?.status, "paused");
	});
});

test("aborting the tool signal stops the audit and the goal does not complete", async () => {
	const started = deferred<AbortSignal>(), verdict = deferred<unknown>();
	const h = stabilizationHarness(async args => { started.resolve(args.signal); return verdict.promise; });
	try {
		await h.start();
		const turn = new AbortController(); // pi's per-run signal: no Escape key involved
		const result = h.tools.get("update_goal").execute("c", { status: "complete" }, turn.signal, undefined, h.ctx);
		const auditSignal = await started.promise;
		turn.abort();
		assert.equal(auditSignal.aborted, true);
		verdict.resolve({ approved: true, output: "ok\n<approved/>" });
		await result;
		assert.equal(h.core.state.goal?.status, "active");
		assert.deepEqual(h.ledger().flatMap(e => e.type === "audit_result" ? [e.verdict] : []), ["error"]);
	} finally { verdict.resolve({ approved: false, output: "" }); await h.cleanup(); }
});

test("a provider error in the auditor is recorded as an error, not a disapproval", async () => {
	scriptChildSession(failingSession);
	const h = stabilizationHarness();
	try {
		h.ctx.model = { provider: "p", id: "m" };
		h.ctx.modelRegistry.find = () => undefined;
		await h.start();
		const result = await h.call("update_goal", { status: "complete" });
		assert.match(result.content[0].text, /Auditor error: 529 overloaded_error/);
		assert.deepEqual(h.ledger().flatMap(e => e.type === "audit_result" ? [e.verdict] : []), ["error"]);
		assert.equal(h.core.state.goal?.status, "active");
	} finally { await h.cleanup(); }
});

test("a provider error in the Oracle is reported as one", async () => {
	const run = await runBlockerOracle({
		ctx: { cwd: "/tmp/goal-oracle", modelRegistry: { find: () => ({ provider: "p", id: "m" }) } } as any,
		goal: createGoal({ objective: "o", autoContinue: true, sisyphus: false }),
		reason: "stuck", attemptedActions: [], recentEvidence: "",
		settings: { enabled: true, provider: "p", model: "m", projectResources: false, maxFailedAttemptsPerBlocker: 2 },
		createSession: async () => failingSession(),
	});
	assert.equal(run.ok, false);
	if (!run.ok) assert.deepEqual([run.errorCode, run.message], ["provider", "529 overloaded_error"]);
});

test("focusing another goal and back continues the first one", async () => {
	let pick = "Alpha";
	await withSession({ hasUI: true, ui: { select: async (_title: string, labels: string[]) => labels.find(label => label.includes(pick)) } }, {}, async h => {
		await h.runCommand("goal-direct", "Beta goal");
		await h.runCommand("goal-direct", "Alpha goal");
		await startRun(h);
		await h.emit("agent_end", { messages: [] });
		await h.emit("agent_settled");
		pick = "Beta";
		await h.runCommand("goal-focus");
		await sleep(50); // Beta's own checkpoint goes out first
		const sent = h.sentMessages.length;
		pick = "Alpha";
		await h.runCommand("goal-focus");
		await until(() => h.sentMessages.length > sent, "a checkpoint for Alpha");
		assert.match(h.core.state.goal!.objective, /Alpha/);
		assert.equal(h.sentMessages.at(-1).details.goalId, h.core.state.goal!.id);
	});
});

test("Escape during a verify command reports the status the goal really has", async () => {
	const turn = new AbortController();
	let idle = true;
	await withSession({ hasUI: true, isIdle: () => idle, ctx: { abort: () => turn.abort() } }, {}, async h => {
		await h.runCommand("goal-direct", "Do the thing. Verification contract: ok. Verify command: `node -e \"setTimeout(()=>{},5000)\"`");
		await startRun(h);
		idle = false;
		const result = h.tools.get("update_goal").execute("c", { status: "complete" }, turn.signal, undefined, h.ctx);
		await until(() => h.notifications.some(text => text.startsWith("Running verify command")), "the verify command");
		h.terminalInput("\x1b");
		assert.equal((await result).content[0].text, "Verify command cancelled. The goal is paused.");
		assert.equal(h.core.state.goal?.status, "paused");
	});
});
