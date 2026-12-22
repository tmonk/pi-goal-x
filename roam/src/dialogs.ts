// The goal tools' questions on Pi Roam, shown as cards. A card can wait for days, so the tool call parks and runs again
// once answered: the answers it has already had come back to it in order, and it goes on from there.
import type { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import { raiseAsAgents, RequestSettled, type ToolExecutionApi, type ToolPark, withRequestInvocation } from "@earendil-works/pi-roam/v1/worker";
import { DIALOGS } from "./contract.ts";

/** The dialogs of one run of a tool call. `parked()` says whether it has to stop and wait for an answer. */
export function createDialogs(api: ToolExecutionApi, context: typeof BACKGROUND_CONTEXT) {
	let asked = 0;
	let park: ToolPark | undefined;
	let card: string | undefined;
	/** Why a question could not be asked, for instance the server stopping: the call has to run again, not answer. */
	let failed: { error: unknown } | undefined;
	const ask = async (question: string, choices?: string[]): Promise<string | undefined> => {
		const type = DIALOGS[asked++];
		if (!type || park) return undefined;
		const invocation = withRequestInvocation({ conversationId: api.conversationId, callId: api.callId, taskId: api.taskId }, context);
		const input = { question, ...(choices ? { choices } : {}) };
		const receipt = await raiseAsAgents(type, { input, why: "The goal is waiting for you." }, invocation);
		const settled = await api.readSignal(RequestSettled, receipt.request, context);
		if (settled?.kind === "value") {
			const { status, result } = settled.value;
			return status === "resolved" ? (result as { text: string }).text : undefined;
		}
		if (receipt.status !== "open" && receipt.status !== "resolved") return undefined;
		card = receipt.request;
		park = { kind: "sleep", signals: [RequestSettled.key(receipt.request)] };
		// Ends this run of the tool; what it does with a dialog left open is thrown away.
		throw new Error("waiting for an answer");
	};
	// The tools catch what a dialog throws and answer with a message, so keep it for the worker.
	const tried = (question: string, choices?: string[]) =>
		ask(question, choices).catch((error: unknown) => {
			if (!park) failed = { error };
			throw error;
		});
	return {
		ui: {
			select: (title: string, options: string[]) => tried(title, options),
			input: (title: string) => tried(title),
		},
		used: () => asked > 0,
		parked: () => park,
		/** The request of the card left open, if one is. */
		card: () => card,
		failed: () => failed,
	};
}
