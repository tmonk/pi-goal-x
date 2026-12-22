// The plugin on a real Pi Roam server with a scripted model.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, type TestHarness, type TestServer, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText, fauxToolCall, ROOT_CONVERSATION_ID, type FauxResponseStep } from "@earendil-works/pi-roam/v1/worker";

const ROOT = fileURLToPath(new URL("../../", import.meta.url));
let t: TestServer;
let h: TestHarness;
beforeEach(async () => {
	t = await testServer({ plugins: [ROOT, TEST_MODEL_PROVIDER] }, context);
	h = await testHarness(t, { plugins: [ROOT] }, context);
});
afterEach(async () => {
	try { await h?.close(context); } finally { await t?.close(context); }
});

/** Each request the model got, as JSON: its messages and tools. */
let requests: { messages: string; tools: string }[] = [];
function script(...steps: (ReturnType<typeof fauxAssistantMessage>)[]) {
	requests = [];
	h.respond([...steps, ...Array.from({ length: 4 }, () => say("(no more script)"))].map((message): FauxResponseStep => (seen) => {
		const { messages, tools } = seen as { messages: unknown; tools?: { name: string }[] };
		requests.push({ messages: JSON.stringify(messages), tools: JSON.stringify(tools?.map((tool) => tool.name) ?? messages) });
		// Stamped when answered, as a provider does: the plugin compares it with when the goal started running.
		return { ...message, timestamp: Date.now() };
	}));
}
const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) => fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
const say = (words: string) => fauxAssistantMessage([fauxText(words)]);
const create = (objective: string, extra: Record<string, unknown> = {}) => call("create_goal", { objective, ...extra });
const complete = () => call("update_goal", { status: "complete", completion_summary: "Written." });
const ask = async (words: string) => assert.equal((await h.ask(words, context)).status, "done");
const results = () => h.results().map((result) => result.text).join("\n---\n");
const continuations = () => (requests.at(-1)!.messages.match(/\[pi-goal-x\] The goal is not finished/g) ?? []).length;

it("keeps going until the auditor approves", async () => {
	script(create("Write the haiku."), say("Thinking."), complete(), say("Looks good.\n<approved/>"), say("Done."));
	await ask("Set a goal: write the haiku.");
	assert.match(results(), /Goal audit approved/);
	assert.match(results(), /Status: complete/);
	// create, idle answer, continuation, audit, closing answer, and no turn after that.
	assert.equal(requests.length, 5);
	assert.match(requests[2]!.messages, /\[pi-goal-x\] The goal is not finished/);
	// The auditor starts fresh: it sees the objective, not the conversation, and has no goal tools.
	assert.match(requests[3]!.messages, /independent completion auditor/);
	assert.doesNotMatch(requests[3]!.messages, /Set a goal: write the haiku/);
	assert.doesNotMatch(requests[3]!.tools, /update_goal|create_goal|goal_control/);
});

it("stays active when the auditor rejects, and stops after turns without work", async () => {
	script(create("Write the haiku."), complete(), say("No haiku exists.\n<disapproved/>"), say("Hm."), say("Hm."), say("Hm."), say("Hm."), say("Extra."));
	await ask("Set a goal.");
	assert.match(results(), /Goal audit rejected/);
	// Three continuations in a row without a tool call, then the goal waits for the user.
	assert.equal(continuations(), 3);
	script(call("get_goal", {}), say("Still open."), say("Hm."), say("Hm."), say("Hm."), say("Hm."));
	await ask("Where is it?");
	assert.match(results(), /Goal [\w-]+: running/);
});

it("tracks tasks and refuses completion while a required one is open", async () => {
	script(
		create("Ship it."),
		call("set_goal_tasks", { tasks: [{ id: "a", title: "Build" }, { id: "b", title: "Test" }], block_completion: true }),
		call("update_goal_task", { updates: [{ task_id: "a", status: "complete" }] }),
		complete(),
		call("update_goal", { status: "paused", reason: "Need a key." }),
		say("Paused."),
	);
	await ask("Set a goal.");
	const all = requests.at(-1)!.messages;
	assert.match(all, /Task list set \(2\)/);
	assert.match(all, /a complete\. 1\/2/);
	assert.match(all, /required tasks|pending|Cannot complete|still/i);
	assert.match(results(), /Goal paused by the agent: Need a key/);
	// Paused: no continuation followed.
	assert.equal(requests.length, 6);
});

it("pauses, resumes and clears only through goal_control", async () => {
	script(create("Write."), call("goal_control", { action: "pause" }), say("Paused."));
	await ask("Set a goal then pause it.");
	assert.equal(requests.length, 3);
	script(call("goal_control", { action: "resume" }), say("On it."), call("goal_control", { action: "clear" }), say("Cleared."));
	await ask("Resume it.");
	assert.match(results(), /Goal cleared/);
	assert.equal(requests.length, 4);
});

it("keeps one open goal per session", async () => {
	script(create("One."), create("Two."), call("goal_control", { action: "pause" }), say("Ok."));
	await ask("Set two goals.");
	assert.match(results(), /already has a running goal/);
});

it("stops continuing when the token budget is spent", async () => {
	script(create("Write.", { token_budget: 1 }), say("Working."), say("Here is what is left."), say("Extra."));
	await ask("Set a goal with a budget.");
	assert.match(requests.at(-1)!.messages, /token budget is spent/);
	assert.equal(requests.length, 3);
});

it("holds the goal after Stop", async () => {
	const stopped = fauxAssistantMessage([fauxText("half an ans")], { stopReason: "aborted" });
	script(create("Write."), stopped);
	await h.ask("Set a goal.", context);
	script(say("Sure, here is the answer to your question."), say("Extra."));
	await ask("Unrelated question?");
	assert.equal(requests.length, 1);
});

it("holds the goal after Stop while a tool call was still to come", async () => {
	const conversation = (await (await h.harness(context)).durable.conversation(ROOT_CONVERSATION_ID, context))!;
	h.respond([
		create("Write."),
		async () => {
			void conversation.abort(context);
			await new Promise((resolve) => setTimeout(resolve, 500));
			return say("Too late.");
		},
	]);
	await h.ask("Set a goal.", context);
	script(say("Here is the answer to your question."), say("Extra."));
	await ask("Unrelated question?");
	assert.equal(requests.length, 1);
});

it("keeps the goal across a worker restart", async () => {
	script(create("Write."), call("goal_control", { action: "pause" }), say("Ok."));
	await ask("Set a goal.");
	await h.restart(context);
	script(call("get_goal", {}), say("Paused."));
	await ask("Where is it?");
	assert.match(results(), /Goal [\w-]+: paused/);
});
