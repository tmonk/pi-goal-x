// The blocker Oracle on Pi Roam: a read-only conversation of its own, owned by the tool call that reported the blocker.
import { configure, type AssistantMessage } from "@earendil-works/pi-roam/v1/worker";
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
// @ts-ignore built by scripts/build-roam.mjs from core.ts, which gives it its types.
import * as built from "../dist/core.js";
import type { AuditCall } from "./auditor.ts";
import { useModel } from "./models.ts";

const { ORACLE_SYSTEM_PROMPT, assistantTurnTokens, buildBlockerOraclePrompt, validateAdvice } = built as typeof import("./core.ts");

const TOOLS = new Set(["read", "grep", "find", "ls"]);
const ANSWER = `\n\nThere is no submit tool here. End your answer with one JSON object and nothing after it: {"diagnosis": string, "alternatives": [{"title": string, "rationale": string, "steps": [string], "expectedEvidence": [string]}], "recommendedIndex": number, "unresolvedQuestions": [string], "disposition": "actionable" | "needs_human" | "insufficient_context"}`;

type Args = Parameters<NonNullable<NonNullable<Parameters<typeof import("./core.ts").createGoalCore>[1]>["runBlockerOracle"]>>[0];
type Result = Awaited<ReturnType<NonNullable<NonNullable<Parameters<typeof import("./core.ts").createGoalCore>[1]>["runBlockerOracle"]>>>;

/** The last JSON object in the answer. */
function lastObject(text: string): unknown {
	const end = text.lastIndexOf("}");
	for (let start = text.indexOf("{"); start >= 0 && start < end; start = text.indexOf("{", start + 1)) {
		try {
			return JSON.parse(text.slice(start, end + 1));
		} catch {}
	}
	return undefined;
}

export async function runOracle(args: Args): Promise<Result> {
	const { api, context, harness } = (args.ctx as unknown as { audit: AuditCall }).audit;
	const { provider, model, thinkingLevel } = args.settings;
	if (!provider || !model) return { ok: false, errorCode: "config", message: "The blocker Oracle is enabled but not fully configured: set both oracle.provider and oracle.model in settings. The executor model is NOT used silently." };
	const tools = (await api.agent(context)).tools.filter((tool) => TOOLS.has(tool.name));
	const own = await useModel(api, harness, provider, model, thinkingLevel, context);
	const id = await api.commit(async (tx) => {
		const child = await tx.createConversation({ ownership: { kind: "task", taskId: api.taskId } });
		await configure(tx, child.id, { instructions: ORACLE_SYSTEM_PROMPT, tools, model: own, ...(thinkingLevel ? { thinkingLevel: thinkingLevel as never } : {}) });
		return child.id;
	}, context);
	const child = (await api.conversation(id, context))!;
	const stop = () => void child.abort(BACKGROUND_CONTEXT).catch(() => {});
	args.signal?.addEventListener("abort", stop, { once: true });
	try {
		await child.submit({ type: "input", content: buildBlockerOraclePrompt({ goal: args.goal, reason: args.reason, attemptedActions: args.attemptedActions.slice(0, 8), recentEvidence: args.recentEvidence }) + ANSWER }, context);
		await child.waitForIdle(context);
	} finally {
		args.signal?.removeEventListener("abort", stop);
	}
	const said = (await (await harness.durable.conversation(id, context))!.context(context)).entries
		.flatMap((entry) => (entry.model ?? []) as readonly { role: string }[])
		.filter((message): message is AssistantMessage => message.role === "assistant");
	const tokens = said.reduce((sum, message) => sum + assistantTurnTokens(message), 0);
	const last = said.at(-1);
	if (args.signal?.aborted) return { ok: false, errorCode: "aborted", message: "Oracle consultation aborted.", tokens };
	if (!last || last.stopReason === "error" || last.stopReason === "aborted") return { ok: false, errorCode: "provider", message: last?.errorMessage ?? "The Oracle gave no answer.", tokens };
	const advice = validateAdvice(lastObject(last.content.map((part) => (part.type === "text" ? part.text : "")).join("\n")));
	return "error" in advice ? { ok: false, errorCode: "invalid_output", message: "Oracle returned no structured advice.", tokens } : { ok: true, advice, tokens };
}
