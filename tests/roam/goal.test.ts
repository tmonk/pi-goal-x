// The extension on a real Pi Roam server with a scripted model.
import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context, type RequestId, Request, RequestInbox, until } from "@earendil-works/pi-roam/v1";
import { owner, TEST_MODEL_PROVIDER, type TestHarness, type TestServer, testHarness, testServer, within } from "@earendil-works/pi-roam/v1/testing";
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

/** Each request the model got: its messages and tool names. */
let requests: { messages: string; tools: string }[] = [];
function script(...steps: (ReturnType<typeof fauxAssistantMessage>)[]) {
	requests = [];
	h.respond([...steps, ...Array.from({ length: 6 }, () => say("(no more script)"))].map((message): FauxResponseStep => (seen) => {
		const { messages, tools } = seen as { messages: unknown; tools?: { name: string }[] };
		requests.push({ messages: JSON.stringify(messages), tools: JSON.stringify(tools?.map((tool) => tool.name)) });
		return { ...message, timestamp: Date.now() };
	}));
}
const call = (name: string, args: Parameters<typeof fauxToolCall>[1]) => fauxAssistantMessage([fauxToolCall(name, args)], { stopReason: "toolUse" });
const say = (words: string) => fauxAssistantMessage([fauxText(words)]);
/** Send `words` and wait for every run that follows. */
async function ask(words: string) {
	await h.ask(words, context);
	const conversation = (await (await h.harness(context)).durable.conversation(ROOT_CONVERSATION_ID, context))!;
	for (let quiet = 0, seen = -1; quiet < 3; ) {
		await conversation.waitForIdle(context);
		await new Promise((resolve) => setTimeout(resolve, 300));
		quiet = requests.length === seen ? quiet + 1 : 0;
		seen = requests.length;
	}
}

/** The card the owner is asked to answer now: waits for it in their Inbox. */
async function openRequest(): Promise<{ request: RequestId; question: string }> {
	const client = await t.client(await owner(t, context), context);
	return client.root(async (ctx) => {
		const inbox = await ctx.get(RequestInbox, {});
		const watching = await inbox.revision.watch(ctx);
		try {
			for (;;) {
				const revision = inbox.revision.value;
				const [row] = (await inbox.actionablePage({ limit: 10 }, ctx)).rows;
				if (row !== undefined) return { request: row.request, question: JSON.stringify(row) };
				await until(inbox.revision, (now) => now !== revision, within("the card", ctx));
			}
		} finally {
			await watching.stop();
		}
	}, context);
}
async function answer({ request }: { request: RequestId }, text: string) {
	const client = await t.client(await owner(t, context), context);
	await client.root(async (ctx) => (await ctx.get(Request, { request })).answer!({ answer: { text } }, ctx), context);
}

it("runs /goal-direct: the goal is created, continued, and the model can pause it", async () => {
	script(say("Working."), call("update_goal", { status: "paused", reason: "Need a key." }));
	await ask("/goal-direct Write a haiku.");
	assert.match(requests[0]!.messages, /PI GOAL ACTIVE/);
	// pi's own checkpoint message starts the next run.
	assert.match(requests[1]!.messages, /pi_goal_continuation/);
	assert.equal(requests.length, 2);
	const entries = await (await (await h.harness(context)).durable.conversation(ROOT_CONVERSATION_ID, context))!.entries({ order: "ascending" }, 100, undefined, context);
	assert.match(JSON.stringify(entries.items), /Goal paused by the agent: Need a key/);
});

it("shows a confirmation as a card, waits for the answer, and creates the goal once it is yes", async () => {
	script(call("propose_goal_draft", { objective: "Write a haiku about rain.\n\nDone when the haiku is in the reply." }), say("Created."));
	const asked = ask("/goal Write a haiku.");
	const request = await openRequest();
	console.log(request.question);
	await answer(request, "Create");
	await asked;
	console.log(h.results().map((result) => `${result.tool} ${result.isError} ${result.text.slice(0, 300)}`).join("\n"), h.errors.map(String));
});
