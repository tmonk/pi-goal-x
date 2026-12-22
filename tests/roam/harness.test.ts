import assert from "node:assert/strict";
import { afterEach, beforeEach, it } from "node:test";
import { fileURLToPath } from "node:url";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { TEST_MODEL_PROVIDER, type TestHarness, type TestServer, testHarness, testServer } from "@earendil-works/pi-roam/v1/testing";
import { fauxAssistantMessage, fauxText } from "@earendil-works/pi-roam/v1/worker";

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

it("loads", async () => {
	h.respond([fauxAssistantMessage([fauxText("Hi.")])]);
	assert.equal((await h.ask("Hello", context)).status, "done");
	console.log(JSON.stringify(h.sections()).slice(0, 3000));
});
