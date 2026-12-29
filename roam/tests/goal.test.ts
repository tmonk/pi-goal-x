// The plugin on a real Pi Roam server with a scripted model.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { TEST_MODEL_PROVIDER, type TestHarness, type TestServer, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall, type FauxResponseStep, ROOT_CONVERSATION_ID } from "@earendil-works/pi-roam/v1/worker";

const ROOT = fileURLToPath(new URL("../", import.meta.url));
const ENVIRONMENTS = fileURLToPath(new URL("../../../node_modules/@earendil-works/pi-roam/plugins/environments", import.meta.url));
let t: TestServer;
let h: TestHarness;
let requests: string[] = [];

beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [ROOT, ENVIRONMENTS], settings: "agent thing" }, context);
});
afterEach(async () => {
	try { await h?.close(context); } finally { await t?.close(context); }
});

const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) => fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
const say = (words: string) => fauxAssistantMessage([fauxText(words)]);
function script(...steps: ReturnType<typeof say>[]) {
	requests = [];
	h.respond(steps.map((message): FauxResponseStep => (seen) => {
		requests.push(JSON.stringify((seen as { messages: unknown }).messages));
		return { ...message, timestamp: Date.now() };
	}));
}
async function ask(words: string) {
	await h.ask(words, context);
	await settled();
}
/** Waits for the answer and for what the goal does after it by itself. */
async function settled() {
	let seen: number;
	do {
		seen = requests.length;
		const conversation = (await (await h.harness(context)).durable.conversation(ROOT_CONVERSATION_ID, context))!;
		await conversation.waitForIdle(context);
		await new Promise((done) => setTimeout(done, 500));
	} while (requests.length !== seen);
}
/** The one goal file in the project, as text. */
async function goalFile(): Promise<string> {
	const location = await (await h.harness(context)).location(conversationKey(ROOT_CONVERSATION_ID), context);
	const dir = join(location!.folder, ".pi/goals");
	// A finished goal moves to archived/.
	const name = (await readdir(dir, { recursive: true })).find((file) => file.endsWith(".md"))!;
	return readFile(join(dir, name), "utf8");
}

it("creates a goal, shows it to the model, continues while it works, and pauses it", async () => {
	script(
		call("create_goal", { objective: "Write a haiku about rain." }),
		...["Created.", "One.", "Two.", "Three.", "never used"].map(say),
	);
	await ask("Make this a goal: write a haiku about rain.");
	assert.match(await goalFile(), /Write a haiku about rain/);
	assert.match(requests[1]!, /PI GOAL ACTIVE/);
	// As in pi: it goes on by itself, and pauses after four turns in a row with no tool call.
	assert.match(requests[2]!, /Continue the goal\./);
	assert.equal(requests.length, 5);
	assert.match(await goalFile(), /no tool call in 4 automatic turns/);

	script(call("create_goal", { objective: "Write a haiku about sun." }), call("update_goal", { status: "paused", reason: "Need a key." }), say("Paused."));
	await ask("Start another, then stop for now.");
	// As in pi, creating and pausing each end the run.
	assert.equal(requests.length, 2);
});

it("keeps the goal when the worker restarts", async () => {
	script(call("create_goal", { objective: "Count to three." }), say("Created."), say("Done for now."));
	await ask("Make this a goal: count to three.");
	await h.restart(context);
	script(call("get_goal", {}), say("Here."), say("Still here."));
	await ask("What is the goal?");
	assert.match(requests[1]!, /Count to three/);
});

it("refuses in a session that works in no folder", async () => {
	await h.close(context);
	h = await testHarness(t, { plugins: [ROOT] }, context);
	script(call("create_goal", { objective: "Go nowhere." }), say("It cannot."));
	await ask("Make this a goal.");
	assert.match(requests[1]!, /need a session that works in a folder/);
});

it("pauses the goal when the person presses Stop", { timeout: 30_000 }, async () => {
	let waiting = false;
	const hang: FauxResponseStep = (_seen, options) =>
		new Promise((done) => {
			waiting = true;
			options?.signal?.addEventListener("abort", () => done({ ...say(""), stopReason: "aborted", timestamp: Date.now() }));
		});
	h.respond([call("create_goal", { objective: "Wait forever." }), hang]);
	const asked = h.ask("Make this a goal: wait forever.", context).catch(() => {});
	const conversation = (await (await h.harness(context)).durable.conversation(ROOT_CONVERSATION_ID, context))!;
	while (!waiting) await new Promise((done) => setTimeout(done, 50));
	await conversation.abort(context);
	await conversation.waitForIdle(context);
	await asked;
	// The run's end is seen just after the run is over.
	while (!/"status": "paused"/.test(await goalFile())) await new Promise((done) => setTimeout(done, 50));
});

/** A haiku goal, its completion asked for, and the auditor's answer. */
async function complete(verdict: string) {
	script(call("create_goal", { objective: "Write a haiku about rain." }), say("Created."), say("Written."));
	await ask("Make this a goal: write a haiku about rain.");
	script(call("update_goal", { status: "complete", completion_summary: "Wrote it." }), say(`Looked.\n${verdict}`), say("So be it."));
	await ask("Finish it.");
}

it("completes a goal the auditor approves", async () => {
	await complete("<approved/>");
	// The auditor is a conversation of its own: it sees the goal and its instructions, not this chat.
	assert.match(requests[1]!, /Write a haiku about rain/);
	assert.doesNotMatch(requests[1]!, /Make this a goal/);
	assert.equal(requests.length, 2);
	assert.match(await goalFile(), /"status": "complete"/);
	const location = await (await h.harness(context)).location(conversationKey(ROOT_CONVERSATION_ID), context);
	const files = await readdir(join(location!.folder, ".pi/goals"), { recursive: true });
	assert.deepEqual(files.filter((file) => file.endsWith(".md")).map((file) => file.split("/")[0]), ["archived"]);
});

it("keeps a goal the auditor rejects", async () => {
	await complete("<disapproved/>");
	assert.match(requests[2]!, /Goal audit rejected/);
	assert.match(await goalFile(), /"status": "active"/);
});

it("says under the step what the core would have told the person", async () => {
	script(call("create_goal", { objective: "Write a haiku about rain." }), say("Created."), say("Written."));
	await ask("Make this a goal: write a haiku about rain.");
	const location = await (await h.harness(context)).location(conversationKey(ROOT_CONVERSATION_ID), context);
	await writeFile(join(location!.folder, ".pi/pi-goal-x-settings.json"), JSON.stringify({ verify: ["true"] }));
	script(call("update_goal", { status: "complete" }), say("<disapproved/>"), say("So be it."));
	await ask("Finish it.");
	assert.match(requests[2]!, /were not confirmed on this machine, so they were not run/);
});

it("sleeps through a wait and comes back to check, also across a restart", { timeout: 60_000 }, async () => {
	script(call("create_goal", { objective: "Watch the build." }), say("Created."));
	await ask("Make this a goal: watch the build.");
	const location = await (await h.harness(context)).location(conversationKey(ROOT_CONVERSATION_ID), context);
	await writeFile(join(location!.folder, ".pi/pi-goal-x-settings.json"), JSON.stringify({ strictExecutionContract: true }));

	const deadline = new Date(Date.now() + 600_000).toISOString();
	script(
		call("update_goal", { continuation: { kind: "wait", reason: "The build is running.", deadline, polling: { interval_seconds: 3, max_checks: 1 } } }),
		call("update_goal", { status: "complete" }),
	);
	await ask("Wait for the build.");
	// The wait ended the run, and nothing more is asked until it is due.
	assert.equal(requests.length, 1);
	assert.match(await goalFile(), /The build is running/);
	await h.restart(context);
	script(call("update_goal", { status: "blocked", reason: "The build never finished." }), say("Blocked."));
	while (requests.length < 1) {
		await h.harness(context);
		await new Promise((done) => setTimeout(done, 500));
	}
	await settled();
	assert.match(requests[0]!, /Continue the goal\./);
	assert.match(await goalFile(), /"status": "blocked"/);
});

it("stops at the token budget", async () => {
	script(call("create_goal", { objective: "Write an epic.", token_budget: 10 }), ...["Far too many words for this budget, well over ten tokens.", "never used"].map(say));
	await ask("Make this a goal with a small budget.");
	assert.doesNotMatch(await goalFile(), /"status": "active"/);
	assert.ok(requests.length < 3);
});

it("runs a command typed in the chat", async () => {
	script(say("Started."), say("One."), say("Two."), say("Three."), say("Four."), say("never used"));
	await ask("/goal-direct Write a haiku about frost.");
	assert.match(requests[0]!, /has just run \/goal-direct/);
	assert.match(await goalFile(), /haiku about frost/);
	script(say("Paused."), say("never used"));
	await ask("/goal-pause");
	assert.equal(requests.length, 1);
	assert.match(await goalFile(), /"status": "paused"/);
});

it("runs the commands that show things with a goal nobody has focused, and goals go on after", async () => {
	script(say("Started."), ...Array.from({ length: 20 }, () => say("Said.")));
	await ask("/goal-direct Write a haiku about frost.");
	for (const command of ["/goal-pause", "/goal-unfocus", "/goal-status", "/goal-status verbose", "/goal-status health", "/goal-list", "/goal-focus", "/goal-settings"]) {
		script(say("Said."));
		await ask(command);
		assert.match(requests[0] ?? "", /has just run|The user typed/, command);
		if (command === "/goal-status") assert.match(requests[0]!, /Open goals: 1, none chosen/);
	}
	// The core's own message has to start a run again.
	script(say("Started."), ...Array.from({ length: 6 }, () => say("Working.")));
	await ask("/goal-direct Write a haiku about rain.");
	assert.ok(requests.length > 1, "the goal did not go on");
});

it("gives a typed drafting command its instructions, with no reply about the command first", async () => {
	script(say("Which haiku?"));
	await ask("/goal a haiku");
	assert.equal(requests.length, 1);
	assert.match(requests[0]!, /GOAL CONFIRMATION focus=goal/);
	assert.doesNotMatch(requests[0]!, /Tell them the outcome/);
	script(say("Noted."));
	await ask("About snow.");
	// Still with the command it came with.
	assert.match(requests[0]!, /GOAL CONFIRMATION focus=goal/);
});

it("continues a draft the project keeps", async () => {
	const location = await (await h.harness(context)).location(conversationKey(ROOT_CONVERSATION_ID), context);
	const drafts = join(location!.folder, ".pi/goals/drafts");
	await mkdir(drafts, { recursive: true });
	await writeFile(join(drafts, "draft-1.json"), JSON.stringify({ mode: "goal", originalTopic: "a haiku about hail", startedAt: "2026-01-01T00:00:00.000Z", auditorEnabled: true }));
	script(say("What tone?"), say("never used"));
	await ask("/goal");
	assert.match(requests[0]!, /a haiku about hail/);
});

it("tells shell hooks, sinks and your module about goal events", async () => {
	const copied = !!process.env.PI_GOAL_X_TEST_COPY;
	const out = await mkdtemp(join(tmpdir(), "pi-goal-x-out-"));
	const module = join(out, "module.mjs");
	await writeFile(module, `import { appendFileSync } from "node:fs";\nexport const onEvent = (event) => appendFileSync(${JSON.stringify(join(out, "module.log"))}, event.type + "\\n");\n`);
	// The person's pi folder: in copy mode, the other machine's.
	const settings = join(out, "pi-goal-x-settings.json");
	await writeFile(settings, JSON.stringify({ module, hooks: { goal_created: `cat > ${out}/hook.json; echo "$PI_GOAL_EVENT" > ${out}/hook.env` }, sinks: { jsonl: join(out, "events.jsonl") } }));
	const before = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = out;
	try {
		await h.restart(context);
		script(say("Started."), say("One."), say("Two."), say("Three."), say("Four."), say("never used"));
		await ask("/goal-direct Write a haiku about dew.");
		const read = (name: string) => readFile(join(out, name), "utf8").catch(() => "");
		for (let i = 0; i < 100 && !(await read("hook.env")); i++) await new Promise((done) => setTimeout(done, 50));
		// A hook runs on the session's machine. Another machine's sinks and module are not used.
		assert.match(await read("hook.json"), /goal_created/);
		assert.match(await read("hook.env"), /goal_created/);
		if (copied) assert.deepEqual([await read("events.jsonl"), await read("module.log")], ["", ""]);
		else {
			assert.match(await read("events.jsonl"), /goal_created/);
			assert.match(await read("module.log"), /goal_created/);
		}
	} finally {
		if (before === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = before;
		await rm(out, { recursive: true, force: true });
	}
});

it("lets your module hold back completion", { skip: !!process.env.PI_GOAL_X_TEST_COPY }, async () => {
	const out = await mkdtemp(join(tmpdir(), "pi-goal-x-out-"));
	const module = join(out, "module.mjs");
	await writeFile(module, `export const beforeComplete = () => ({ block: "Not on a Friday." });\n`);
	await writeFile(join(out, "settings.json"), JSON.stringify({ module }));
	process.env.PI_GOAL_GLOBAL_SETTINGS_FILE = join(out, "settings.json");
	try {
		await h.restart(context);
		script(call("create_goal", { objective: "Write a haiku about mist." }), say("Created."), say("Written."));
		await ask("Make this a goal: write a haiku about mist.");
		script(call("update_goal", { status: "complete", completion_summary: "Wrote it." }), say("So be it."), say("Spare."));
		await ask("Finish it.");
		assert.match(requests[1]!, /Not on a Friday/);
		assert.match(await goalFile(), /"status": "active"/);
	} finally {
		delete process.env.PI_GOAL_GLOBAL_SETTINGS_FILE;
		await rm(out, { recursive: true, force: true });
	}
});

it("asks the Oracle before a goal is blocked", async () => {
	script(call("create_goal", { objective: "Open the door." }), say("Created."), say("Tried."));
	await ask("Make this a goal: open the door.");
	const location = await (await h.harness(context)).location(conversationKey(ROOT_CONVERSATION_ID), context);
	await writeFile(join(location!.folder, ".pi/pi-goal-x-settings.json"), JSON.stringify({ oracle: { enabled: true, provider: "faux", model: "faux-1" } }));
	const advice = { diagnosis: "The key is under the mat.", alternatives: [{ title: "Lift the mat", rationale: "Keys hide there.", steps: ["Lift it."], expectedEvidence: ["A key."] }], recommendedIndex: 0, unresolvedQuestions: [], disposition: "actionable" };
	script(call("update_goal", { status: "blocked", reason: "No key." }), say(JSON.stringify(advice)), say("Trying the mat."), say("Done for now."), say("Spare."), say("Spare."), say("Spare."));
	await ask("Is it blocked?");
	// The Oracle is a conversation of its own: it sees the blocker, not this chat.
	assert.match(requests[1]!, /No key/);
	assert.doesNotMatch(requests[1]!, /Is it blocked/);
	assert.match(requests[2]!, /Lift the mat/);
	assert.doesNotMatch(await goalFile(), /"status": "blocked"/);
});
