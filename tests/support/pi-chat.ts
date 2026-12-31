// A chat of pi's own, made and read with pi's session code, for the Pi Roam tests. Usage:
// node pi-chat.ts <folder> write <goal id> | more <words> | stale <words> | goal <goal id> | copy | run | ran | ask | plain | drafted <goal id> | read
// `more` goes on with the newest chat, as pi would after /resume; `read` answers what pi makes of it.
import { SessionManager } from "@earendil-works/pi-coding-agent";

const [cwd, action, goalId] = process.argv.slice(2) as [string, "write" | "more" | "stale" | "goal" | "copy" | "run" | "ran" | "ask" | "plain" | "drafted" | "read", string?];
const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2, cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 } };
const said = (content: unknown[], stopReason = "stop") => ({ role: "assistant" as const, content, api: "anthropic-messages", provider: "anthropic", model: "claude", usage, stopReason, timestamp: Date.now() });

let found: unknown;
if (action === "write") {
	const chat = SessionManager.create(cwd);
	const user = (words: string) => chat.appendMessage({ role: "user", content: words, timestamp: Date.now() });
	user("Forgotten by the summary.");
	chat.appendMessage(said([{ type: "text", text: "Also forgotten." }]) as never);
	const kept = user("Name a rain word in pi.");
	chat.appendMessage(said([{ type: "toolCall", id: "call-1", name: "bash", arguments: { command: "echo petrichor" } }], "toolUse") as never);
	chat.appendMessage({ role: "toolResult", toolCallId: "call-1", toolName: "bash", content: [{ type: "text", text: "petrichor" }], isError: false, timestamp: Date.now() } as never);
	chat.appendCompaction("Earlier, pi talked about the weather.", kept, 100);
	chat.appendMessage(said([{ type: "text", text: "Petrichor, said pi." }]) as never);
	chat.appendCustomEntry("pi-goal-focus", { version: 1, focusedGoalId: goalId, reason: "selected" });
	found = chat.getSessionFile();
} else if (action === "plain") {
	// A chat with no goal at all.
	const chat = SessionManager.create(cwd);
	chat.appendMessage({ role: "user", content: "Name a wind word.", timestamp: Date.now() });
	chat.appendMessage(said([{ type: "text", text: "Zephyr." }]) as never);
	found = chat.getSessionFile();
} else if (action === "drafted") {
	// A chat that only drafted a goal: nothing in it is the person's own words.
	const chat = SessionManager.create(cwd);
	chat.appendMessage({ role: "user", content: "[GOAL CONFIRMATION focus=goal]\nSteps.", timestamp: Date.now() });
	chat.appendMessage(said([{ type: "text", text: "Drafted." }]) as never);
	chat.appendCustomEntry("pi-goal-focus", { version: 1, focusedGoalId: goalId, reason: "selected" });
	found = chat.getSessionFile();
} else {
	const listed = (await SessionManager.list(cwd)).sort((a, b) => b.modified.getTime() - a.modified.getTime());
	const newest = listed[0];
	const chat = SessionManager.open(newest!.path);
	// Back to the first message, as if nothing after it had been read.
	if (action === "stale") chat.branch(chat.getEntries().find((entry) => entry.type === "message")!.id);
	if (action === "more" || action === "stale") {
		chat.appendMessage({ role: "user", content: goalId!, timestamp: Date.now() });
		chat.appendMessage(said([{ type: "text", text: `pi heard: ${goalId}` }]) as never);
	}
	// A goal made in pi in this chat: pi notes that the chat is on it.
	if (action === "goal") chat.appendCustomEntry("pi-goal-focus", { version: 1, focusedGoalId: goalId, reason: "selected" });
	// What the extension does with words Roam added while pi was busy: a copy on pi's own way, noted as one.
	if (action === "copy") {
		const last = chat.getBranch().reverse().find((entry) => entry.type === "message" && entry.message.role === "user")!;
		const id = chat.appendMessage((last as { message: Parameters<SessionManager["appendMessage"]>[0] }).message);
		chat.appendCustomEntry("pi-goal-x-roam-copy", { ids: [id] });
	}
	// A command pi is in the middle of, and then its result.
	if (action === "run") chat.appendMessage(said([{ type: "toolCall", id: "call-slow", name: "bash", arguments: { command: "sleep 60" } }], "toolUse") as never);
	if (action === "ran") chat.appendMessage({ role: "toolResult", toolCallId: "call-slow", toolName: "bash", content: [{ type: "text", text: "slept" }], isError: false, timestamp: Date.now() } as never);
	// An audit's note, which pi only draws.
	if (action === "ask") chat.appendCustomMessageEntry("pi-goal-audit-event", "AUDIT-NOTE", true);
	if (action === "ask") chat.appendMessage(said([{ type: "toolCall", id: "call-ask", name: "goal_questionnaire", arguments: { questions: [{ question: "Which rain?", options: ["soft", "hard"] }] } }], "toolUse") as never);
	found = {
		chats: listed.length,
		name: newest!.name,
		messages: chat.buildSessionContext().messages,
		focus: [...chat.getBranch()].reverse().find((entry) => entry.type === "custom" && entry.customType === "pi-goal-focus"),
	};
}
process.stdout.write(`\nCHAT ${JSON.stringify(found)}\n`);
process.exit(0);
