// A conversation's goal. Pi Roam keeps it in the session's own store, so it survives restarts and reloads.
import { defineDoc, UsageDoc, type ConversationId, type ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import type { GoalLedgerEvent } from "../extensions/goal-ledger.ts";
import { normalizeGoalRecord, type GoalRecord } from "../extensions/goal-record.ts";
import { goalPlugin } from "./plugin.ts";

/** How many goal events `get_goal`'s history keeps. */
const EVENTS_KEPT = 200;

export type GoalState = {
	goal: GoalRecord | null;
	events: GoalLedgerEvent[];
	/** Tokens the conversation had spent when the goal was created. */
	tokenBaseline: number;
	/** When the goal was created or last resumed. A Stop after this holds it. */
	runningSince: number;
};

/** A goal record is plain JSON, but its type does not say so. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type StoredState = { goal: any; events: any[]; tokenBaseline: number; runningSince: number };

export const GoalDoc = defineDoc<StoredState>({
	kind: goalPlugin.id("goal"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ goal: null, events: [], tokenBaseline: 0, runningSince: 0 }),
	checkpointWhen: () => true,
});

/** Stored JSON has no `undefined`. */
const json = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;

type Reader = Pick<ToolExecutionApi, "snapshot">;
export type Context = Parameters<ToolExecutionApi["commit"]>[1];

export async function readState(api: Reader, conversation: ConversationId, context: Context): Promise<GoalState> {
	const state = (await api.snapshot(GoalDoc, conversation, context)) ?? GoalDoc.definition.initial();
	const stored = json(state) as unknown as GoalState;
	return { ...stored, goal: normalizeGoalRecord(stored.goal) };
}

/** Uncached input and output tokens of the whole conversation, counted as a goal's usage is. */
export async function conversationTokens(api: Reader, conversation: ConversationId, context: Context): Promise<number> {
	const usage = await api.snapshot(UsageDoc, conversation, context);
	return Object.values(usage?.models ?? {}).reduce((sum, each) => sum + each.input + each.output, 0);
}

/**
 * Change the goal in one transaction. `change` returns the new state, or a string saying why nothing changed.
 */
export async function changeState(
	api: ToolExecutionApi,
	context: Context,
	change: (state: GoalState) => Partial<GoalState> & { event?: GoalLedgerEvent | GoalLedgerEvent[] } | string,
): Promise<string | GoalState> {
	return api.commit(async (tx) => {
		const doc = await tx.doc(GoalDoc, api.conversationId);
		const state = json(doc) as unknown as GoalState;
		const changed = change({ ...state, goal: normalizeGoalRecord(state.goal) });
		if (typeof changed === "string") return changed;
		const { event, ...next } = changed;
		if (next.goal) next.goal = { ...next.goal, revision: (state.goal?.revision ?? 0) + 1 };
		const events = [...state.events, ...(event ? [event].flat() : [])].slice(-EVENTS_KEPT);
		const result = json({ ...state, ...next, events });
		Object.assign(doc, result);
		return result;
	}, context);
}
