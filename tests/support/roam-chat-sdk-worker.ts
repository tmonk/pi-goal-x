// pi itself, with the extension loaded and outside the test runner's stubs: what Roam adds to a chat's file is read in.
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { createAgentSession, DefaultResourceLoader, SessionManager, SettingsManager } from "@earendil-works/pi-coding-agent";

const cwd = mkdtempSync(join(tmpdir(), "goal-roam-chat-"));
process.on("exit", () => rmSync(cwd, { recursive: true, force: true }));
const chat = SessionManager.create(cwd, cwd);
chat.appendMessage({ role: "user", content: "Said in pi.", timestamp: Date.now() });
chat.appendMessage({ role: "assistant", content: [{ type: "text", text: "Heard." }], api: "anthropic-messages", provider: "anthropic", model: "claude", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: Date.now() });

// The source, not goal.ts: that prefers a build in dist/ when one is lying about.
const settingsManager = SettingsManager.inMemory();
const resourceLoader = new DefaultResourceLoader({ cwd, agentDir: cwd, settingsManager, noExtensions: true, additionalExtensionPaths: [fileURLToPath(new URL("../../extensions/goal-shell.ts", import.meta.url))] });
await resourceLoader.reload();
const { session } = await createAgentSession({ cwd, agentDir: cwd, settingsManager, resourceLoader, sessionManager: chat });
await session.bindExtensions({});

/** A turn as Roam writes it into the file. */
function roamSays(id: string, words: string) {
	const last = JSON.parse(readFileSync(chat.getSessionFile()!, "utf8").trim().split("\n").at(-1)!) as { id: string };
	appendFileSync(chat.getSessionFile()!, `${JSON.stringify({ type: "message", id, parentId: last.id, timestamp: new Date().toISOString(), message: { role: "user", content: words, timestamp: Date.now() } })}\n`);
}

// A chat Roam does not keep is left alone.
roamSays("other001", "Not from Roam.");
await new Promise((resolve) => setTimeout(resolve, 1500));
assert.equal(chat.getEntry("other001"), undefined);

appendFileSync(chat.getSessionFile()!, `${JSON.stringify({ type: "custom", id: "mark0001", parentId: "other001", timestamp: new Date().toISOString(), customType: "pi-goal-x-roam", data: { session: "a" } })}\n`);
roamSays("roam0001", "Said in Roam.");
// Read in with nothing typed: a command or a goal's own run goes on from it too.
for (let waited = 0; !chat.getEntry("roam0001") && waited < 100; waited++) await new Promise((resolve) => setTimeout(resolve, 100));
assert.ok(chat.getEntry("roam0001"), "the watch read it in");

// And a message sent before the watch has looked.
roamSays("roam0002", "More from Roam.");
await session.extensionRunner.emitInput("Back in pi.", undefined, "interactive");
assert.ok(chat.getEntry("roam0002"), "the input read it in");
chat.appendMessage({ role: "user", content: "Back in pi.", timestamp: Date.now() });
assert.match(JSON.stringify(chat.buildSessionContext().messages), /Said in pi.*Said in Roam.*More from Roam.*Back in pi/);
session.dispose();
process.exit(0);
