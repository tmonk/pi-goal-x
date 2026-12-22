// The completion audit on Pi Roam: a conversation of its own, owned by the tool call that asked for the completion, so
// stopping the call stops the audit. It reads the project with the session's own file and shell tools.
import { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { configure, type AssistantMessage, type ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
import { useModel } from "./models.ts";
// @ts-ignore built by scripts/build-roam.mjs from core.ts, which gives it its types.
import * as built from "../dist/core.js";

const { AUDITOR_SYSTEM_PROMPT, assistantTurnTokens, buildGoalAuditorPrompt, parseAuditorDecision } = built as typeof import("./core.ts");

/** The tools an audit may use, of those the session has. */
const AUDIT_TOOLS = new Set(["read", "grep", "find", "ls", "bash"]);

/** The tool call an audit runs under, which the shared completion flow hands back with its `ctx`. */
export type AuditCall = { api: ToolExecutionApi; context: typeof BACKGROUND_CONTEXT; harness: OpenHarness };

type Args = Parameters<NonNullable<Parameters<typeof import("./core.ts").createGoalCore>[1]>["runCompletionAuditor"] & {}>[0];

export async function runAudit(args: Args): Promise<{ approved: boolean; disapproved: boolean; output: string; model?: string; error?: string; tokens?: number }> {
	const { api, context, harness } = (args.ctx as unknown as { audit: AuditCall }).audit;
	const { provider, model, thinkingLevel, auditorTimeoutMinutes, auditorMaxToolCalls } = args.settings ?? {};
	const failed = (error: string, output = "", tokens = 0) => ({ approved: false, disapproved: true, output, error, tokens });
	if ((provider === undefined) !== (model === undefined)) return failed("Set both the auditor's provider and model, or neither.");
	const tools = (await api.agent(context)).tools.filter((tool) => AUDIT_TOOLS.has(tool.name));
	const own = provider && model ? await useModel(api, harness, provider, model, thinkingLevel, context) : undefined;
	const id = await api.commit(async (tx) => {
		const child = await tx.createConversation({ ownership: { kind: "task", taskId: api.taskId } });
		await configure(tx, child.id, {
			instructions: AUDITOR_SYSTEM_PROMPT,
			tools,
			...(own ? { model: own } : {}),
			...(thinkingLevel ? { thinkingLevel: thinkingLevel as never } : {}),
			...(auditorMaxToolCalls ? { maxTurns: auditorMaxToolCalls } : {}),
		});
		return child.id;
	}, context);
	const child = (await api.conversation(id, context))!;
	const stop = () => void child.abort(BACKGROUND_CONTEXT).catch(() => {});
	let timedOut = false;
	const timer = auditorTimeoutMinutes ? setTimeout(() => ((timedOut = true), stop()), auditorTimeoutMinutes * 60_000) : undefined;
	args.signal?.addEventListener("abort", stop, { once: true });
	try {
		await child.submit({ type: "input", content: buildGoalAuditorPrompt(args) }, context);
		await child.waitForIdle(context);
	} finally {
		clearTimeout(timer);
		args.signal?.removeEventListener("abort", stop);
	}
	const said = (await (await harness.durable.conversation(id, context))!.context(context)).entries
		.flatMap((entry) => (entry.model ?? []) as readonly { role: string }[])
		.filter((message): message is AssistantMessage => message.role === "assistant");
	const output = said.flatMap((message) => message.content.map((part) => (part.type === "text" ? part.text : ""))).join("\n").trim();
	const tokens = said.reduce((sum, message) => sum + assistantTurnTokens(message), 0);
	const last = said.at(-1);
	if (args.signal?.aborted) return failed("Auditor aborted.", output, tokens);
	if (timedOut) return failed(`Audit stopped: the auditor ran longer than ${auditorTimeoutMinutes} minutes without a verdict.`, output, tokens);
	if (!last || last.stopReason === "error" || last.stopReason === "aborted") return failed(last?.errorMessage ?? "The auditor gave no answer.", output, tokens);
	const answer = last.content.map((part) => (part.type === "text" ? part.text : "")).join("\n");
	return { ...parseAuditorDecision(answer), output, model: `${last.provider}/${last.model}`, tokens };
}
