// Real Pi SDK, mock provider: a goal is completed through the real auditor, or blocked through the real Oracle.
// Checks what mocks hide: every request the goal causes is counted, and every extension a child session
// starts is shut down. Prints one JSON line. Usage: node real-flow-sdk-worker.mjs <scenario>
// complete: the auditor approves. blocked: the Oracle says a human is needed, so the goal blocks.
// advice: the Oracle suggests another path, so the goal stays active. silent: the Oracle never submits advice.
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync, existsSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";

const scenario = process.argv[2];
assert.ok(["complete", "blocked", "advice", "silent"].includes(scenario), "scenario");
const root = mkdtempSync(path.join(tmpdir(), "goal-real-flow-"));
const cwd = path.join(root, "project");
const agentDir = path.join(root, "agent");
mkdirSync(path.join(cwd, ".pi"), { recursive: true });
mkdirSync(path.join(agentDir, "extensions"), { recursive: true });
const probeLog = path.join(root, "probe.log");
// Only child sessions load this (the main session is built without extensions), so every start must meet a shutdown.
writeFileSync(path.join(agentDir, "extensions", "probe.ts"), `import { appendFileSync } from "node:fs";
export default function (pi) {
	pi.on("session_start", () => appendFileSync(${JSON.stringify(probeLog)}, "start\\n"));
	pi.on("session_shutdown", () => appendFileSync(${JSON.stringify(probeLog)}, "shutdown\\n"));
}
`);
process.env.PI_CODING_AGENT_DIR = agentDir;
process.env.PI_GOAL_GLOBAL_SETTINGS_FILE = path.join(root, "no-global");

const { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } = await import("@earendil-works/pi-coding-agent");
const { default: goalExtension } = await import("./eager-goal-extension.ts");
const { createGoal, goalFocusDetails } = await import("../../extensions/goal-record.ts");
const { writeActiveGoalFile, parseGoalFile } = await import("../../extensions/storage/goal-files.ts");

const served = []; // { kind, tokens } for every request
let core, session;
const server = createServer(async (req, res) => {
	let body = ""; for await (const chunk of req) body += chunk;
	const text = body;
	const kind = /read-only completion auditor/i.test(text) ? "audit" : /read-only blocker adviser/i.test(text) ? "oracle" : "executor";
	const sawToolResult = /function_call_output/.test(text);
	const usage = { audit: [7, 3], oracle: [5, 2], executor: [11, 4] }[kind];
	served.push({ kind, tokens: usage[0] + usage[1] });
	let item;
	if (kind === "executor" && !sawToolResult) {
		const args = scenario === "complete"
			? { status: "complete", continuation: { kind: "ready" }, reason: "", suggested_action: "", attempted_actions: [], completion_summary: "done" }
			: { status: "blocked", reason: "Needs a credential nobody has", attempted_actions: ["asked", "searched"] };
		item = { id: "fc_1", type: "function_call", call_id: "call_1", name: "update_goal", arguments: JSON.stringify(args), status: "completed" };
	} else if (kind === "oracle" && !sawToolResult && scenario !== "silent") {
		const advice = { diagnosis: "Only the owner can supply it.", alternatives: [{ title: "Ask the owner", rationale: "Nobody else has it", steps: ["Ask"], expectedEvidence: ["a key"] }], recommendedIndex: 0, unresolvedQuestions: [], disposition: scenario === "advice" ? "actionable" : "needs_human" };
		item = { id: "fc_2", type: "function_call", call_id: "call_2", name: "submit_goal_oracle_advice", arguments: JSON.stringify(advice), status: "completed" };
	} else {
		const message = kind === "audit" ? "Evidence checked.\n<approved/>" : "Done.";
		item = { id: "msg_1", type: "message", role: "assistant", status: "completed", content: [{ type: "output_text", text: message, annotations: [] }] };
	}
	res.writeHead(200, { "content-type": "text/event-stream" });
	const emit = (event) => res.write(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`);
	const isCall = item.type === "function_call";
	emit({ type: "response.output_item.added", output_index: 0, item: isCall ? { ...item, arguments: "" } : { ...item, content: [] } });
	if (isCall) emit({ type: "response.function_call_arguments.delta", output_index: 0, item_id: item.id, delta: item.arguments });
	else emit({ type: "response.output_text.delta", output_index: 0, content_index: 0, delta: item.content[0].text });
	emit({ type: "response.output_item.done", output_index: 0, item });
	emit({ type: "response.completed", response: { id: `resp_${served.length}`, status: "completed", output: [item], usage: { input_tokens: usage[0], output_tokens: usage[1], total_tokens: usage[0] + usage[1] } } });
	res.end();
});

try {
	await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
	writeFileSync(path.join(cwd, ".pi/pi-goal-x-settings.json"), JSON.stringify({
		disabled: false, maxAutonomousRuns: 0, auditorProjectResources: true,
		oracle: { enabled: true, provider: "fixture", model: "fixture", projectResources: true },
	}));
	const goal = writeActiveGoalFile({ cwd }, { ...createGoal({ objective: "Real flow check.", autoContinue: false, sisyphus: false }) });
	const manager = SessionManager.create(cwd, path.join(root, "sessions"));
	manager.appendCustomEntry("pi-goal-focus", goalFocusDetails(goal.id, "created"));
	const runtime = await ModelRuntime.create({ authPath: path.join(root, "auth"), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
	runtime.registerProvider("fixture", { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, api: "openai-responses", apiKey: "fixture-only", models: [{ id: "fixture", name: "fixture", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200000, maxTokens: 512 }] });
	const loader = new DefaultResourceLoader({ cwd, agentDir, noExtensions: true, noSkills: true, noThemes: true, noPromptTemplates: true, noContextFiles: true, extensionFactories: [(pi) => { goalExtension(pi); core = pi._goalCore; }] });
	await loader.reload();
	({ session } = await createAgentSession({ cwd, agentDir, modelRuntime: runtime, model: runtime.getModel("fixture", "fixture"), resourceLoader: loader, sessionManager: manager, settingsManager: SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } }) }));
	await session.bindExtensions({});
	await session.prompt("Do the thing.");

	const expected = served.reduce((sum, request) => sum + request.tokens, 0);
	let recorded;
	if (scenario === "complete") {
		const dir = path.join(cwd, ".pi/goals/archived");
		recorded = readdirSync(dir).map((name) => parseGoalFile(path.join(dir, name))).find((g) => g?.id === goal.id);
		assert.equal(recorded?.status, "complete");
	} else {
		recorded = core.state.goal;
		assert.equal(recorded?.status, scenario === "blocked" ? "blocked" : "active");
	}
	const lines = existsSync(probeLog) ? readFileSync(probeLog, "utf8").trim().split("\n").filter(Boolean) : [];
	const starts = lines.filter((l) => l === "start").length;
	const shutdowns = lines.filter((l) => l === "shutdown").length;
	console.log(JSON.stringify({ scenario, kinds: served.map((r) => r.kind), counted: recorded.usage.tokensUsed, expected, starts, shutdowns }));
} finally {
	core?.scheduler.shutdown(); core?.runtime.clearContinuationState();
	if (session) { await session.abort(); session.dispose(); }
	server.closeAllConnections(); await new Promise((resolve) => server.close(resolve));
	rmSync(root, { recursive: true, force: true });
}
