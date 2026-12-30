// The real session manager, outside the test runner's stubs.
import assert from "node:assert/strict";
import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SessionManager } from "@earendil-works/pi-coding-agent";
import { readRoamChat } from "../../extensions/goal-roam-chat.ts";

const cwd = mkdtempSync(join(tmpdir(), "goal-roam-chat-"));
process.on("exit", () => rmSync(cwd, { recursive: true, force: true }));
const chat = SessionManager.create(cwd, cwd);
chat.appendMessage({ role: "user", content: "Said in pi.", timestamp: Date.now() });
chat.appendMessage({ role: "assistant", content: [{ type: "text", text: "Heard." }], api: "anthropic-messages", provider: "anthropic", model: "claude", usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } }, stopReason: "stop", timestamp: Date.now() });
chat.appendCustomEntry("pi-goal-x-roam", { session: "a" });
const notices: string[] = [];
const ctx = { sessionManager: chat, hasUI: true, isIdle: () => true, ui: { notify: (text: string) => void notices.push(text) } } as never;
readRoamChat(ctx);
assert.equal(notices.length, 0);

const line = { type: "message", id: "roam0001", parentId: chat.getLeafId(), timestamp: new Date().toISOString(), message: { role: "user", content: "Said in Roam.", timestamp: Date.now() } };
appendFileSync(chat.getSessionFile()!, `${JSON.stringify(line)}\n`);
readRoamChat(ctx);
assert.equal(notices.length, 1);
chat.appendMessage({ role: "user", content: "Back in pi.", timestamp: Date.now() });
assert.match(JSON.stringify(chat.buildSessionContext().messages), /Said in pi.*Said in Roam.*Back in pi/);
