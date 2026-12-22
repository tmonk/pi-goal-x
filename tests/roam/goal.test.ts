// The plugin on a real Pi Roam server with a scripted model.
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { TEST_MODEL_PROVIDER, type TestHarness, type TestServer, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall, type FauxResponseStep, ROOT_CONVERSATION_ID } from "@earendil-works/pi-roam/v1/worker";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
let t: TestServer;
let h: TestHarness;
let requests: string[] = [];

beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [ROOT], settings: "agent thing" }, context);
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
	const conversation = (await (await h.harness(context)).durable.conversation(ROOT_CONVERSATION_ID, context))!;
	await conversation.waitForIdle(context);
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
		say("Created."),
		say("never used"),
	);
	await ask("Make this a goal: write a haiku about rain.");
	assert.match(await goalFile(), /Write a haiku about rain/);
	assert.match(requests[1]!, /PI GOAL ACTIVE/);
	// The run used a tool, so it goes on once; an answer alone ends it.
	assert.match(requests[2]!, /pi_goal_continuation/);
	assert.equal(requests.length, 3);

	script(call("update_goal", { status: "paused", reason: "Need a key." }), say("Paused."));
	await ask("Stop for now.");
	assert.match(await goalFile(), /"status": "paused"/);
	assert.equal(requests.length, 2);
	assert.doesNotMatch(requests[1]!, /PI GOAL ACTIVE/);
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
	assert.match(await goalFile(), /"status": "paused"/);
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
});

it("keeps a goal the auditor rejects", async () => {
	await complete("<disapproved/>");
	assert.match(requests[2]!, /Goal audit rejected/);
	assert.match(await goalFile(), /"status": "active"/);
});

it("sets a task list and marks a task done", async () => {
	script(call("create_goal", { objective: "Write two haiku." }), say("Created."), say("Later."));
	await ask("Make this a goal: write two haiku.");
	script(
		call("set_goal_tasks", { tasks: [{ id: "rain", title: "A haiku about rain" }, { id: "snow", title: "A haiku about snow" }] }),
		call("update_goal_task", { task_id: "rain", status: "complete", evidence: "Written." }),
		say("One done."),
		say("Waiting."),
	);
	await ask("Plan it, then do the first.");
	const goal = await goalFile();
	assert.match(goal, /A haiku about snow/);
	assert.match(goal, /"status": "complete"/);
});
