// The completion auditor: a fresh conversation, without the goal tools, that only sees the objective and the claim.
import { configure, type Extension, type ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import { AUDITOR_SYSTEM_PROMPT, buildGoalAuditorPrompt, parseAuditorDecision } from "../extensions/goal-auditor-prompt.ts";
import type { GoalLedgerEvent } from "../extensions/goal-ledger.ts";
import type { GoalRecord } from "../extensions/goal-record.ts";
import { detailedSummary } from "../extensions/goal-summary.ts";

/** What the auditor's conversation is made without. */
export type AuditorExtensions = () => Extension[];

export async function audit(
	api: ToolExecutionApi,
	context: Parameters<ToolExecutionApi["commit"]>[1],
	extensions: AuditorExtensions,
	goal: GoalRecord,
	events: GoalLedgerEvent[],
	completionSummary: string | undefined,
): Promise<{ approved: boolean; output: string; error?: string }> {
	// Owned by this call, so Stop ends the audit too, and a rerun finds the same conversation.
	const child = await api.commit(async (tx) => {
		const existing = (await tx.scanConversations({ ownerTaskId: api.taskId }, 1)).items[0];
		if (existing) return existing.id;
		const made = await tx.createConversation({ ownership: { kind: "task", taskId: api.taskId } });
		await configure(tx, made.id, { extensions: { remove: extensions() } });
		return made.id;
	}, context);
	await api.details({ conversationId: child }, context);
	const tail = events.slice(-8).map((event) => `- ${event.at} ${event.type}${"taskId" in event ? ` (task ${event.taskId})` : ""}`);
	const prompt = buildGoalAuditorPrompt({
		goal,
		detailedSummary: detailedSummary(goal),
		completionSummary,
		warmContext: tail.length ? `Recent goal events:\n${tail.join("\n")}` : null,
	});
	const handle = (await api.conversation(child, context))!;
	const submitted = await handle.submit({ type: "input", content: `${AUDITOR_SYSTEM_PROMPT}\n\n${prompt}`, requestId: `pi-goal-x-audit:${api.taskId}` }, context);
	const settled = await submitted.wait(context);
	if (settled.type !== "input" || settled.status !== "done") {
		return { approved: false, output: "", error: `the audit did not finish (${settled.type === "input" ? settled.reason : settled.status})` };
	}
	const answer = await api.commit((tx) => tx.entry(settled.answer), context);
	const message = answer?.model?.[0];
	const output = message?.role === "assistant"
		? message.content.flatMap((part) => (part.type === "text" ? [part.text] : [])).join("\n").trim()
		: "";
	return { approved: parseAuditorDecision(output).approved, output };
}
