// Keeps an active goal going: when the agent would end its run, this adds one more turn.
import { ToolResultEntry, UserEntry, type AssistantMessage, type HookApi } from "@earendil-works/pi-roam/v1/worker";
import type { GoalRecord } from "../extensions/goal-record.ts";
import { goalText } from "./prompt.ts";
import { conversationTokens, readState } from "./state.ts";

/** Turns in a row without a tool call after which the goal waits for the user. */
const IDLE_LIMIT = 3;
/** How far back the history is read. */
const LOOK_BACK = 200;

const MARK = "[pi-goal-x]";
const BUDGET_NOTE = `${MARK} The goal's token budget is spent.`;

type Context = Parameters<HookApi["entries"]>[3];

/** `answer` is the one about to end the run; `stoppedAt` is when the user last pressed Stop, if this worker saw it. */
export async function continuation(api: HookApi, answer: AssistantMessage, stoppedAt: number, context: Context): Promise<string | undefined> {
	const { goal, tokenBaseline, runningSince } = await readState(api, api.conversationId, context);
	// Stop holds the goal until it is resumed.
	if (!goal || goal.status !== "active" || !goal.autoContinue || stoppedAt >= runningSince) return undefined;
	const { items } = await api.entries({ order: "descending" }, LOOK_BACK, undefined, context);

	let idle = 0;
	let working = false;
	let sent: string | undefined;
	let budgetTold = false;
	for (const entry of items) {
		const message = entry.model?.[0];
		// A stop during an answer is also in the history, which outlives the worker.
		if (message?.role === "assistant" && message.stopReason === "aborted" && message.timestamp >= runningSince) return undefined;
		if (entry.kind === ToolResultEntry.kind) working = true;
		if (entry.kind === UserEntry.kind && message?.role === "user") {
			const content = typeof message.content === "string" ? message.content : message.content.flatMap((p) => (p.type === "text" ? [p.text] : [])).join("");
			if (content.startsWith(BUDGET_NOTE)) budgetTold = true;
			else if (content.startsWith(MARK)) {
				if (!working) idle++;
				if (sent === undefined && content.includes("[PI GOAL ACTIVE")) sent = content;
			} else working = true;
		}
	}
	if (idle >= IDLE_LIMIT) return undefined;

	// The answer's own usage is recorded after this hook.
	const spent = async () => (await conversationTokens(api, api.conversationId, context)) + answer.usage.input + answer.usage.output - tokenBaseline;
	if (goal.tokenBudget !== undefined && (await spent()) >= goal.tokenBudget) {
		return budgetTold ? undefined : `${BUDGET_NOTE} Stop working, say what is done and what is left, and end your turn.`;
	}
	return continueText(goal, sent);
}

/** The whole goal only when it changed since it was last sent, so the history stays small and the cache keeps. */
function continueText(goal: GoalRecord, sent: string | undefined): string {
	const state = goalText(goal);
	const short = `${MARK} The goal is not finished. Keep working on it. goalId=${goal.id}`;
	return sent?.includes(state) ? short : `${short}\n\n${state}`;
}

