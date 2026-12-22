// pi's settings name a provider as pi does ("anthropic"). In Pi Roam a provider is one the person added, with an id of
// its own, so a name Roam does not know means: whichever of their providers has that model, else the one so named. The
// same settings file then works in both.
//
// A session's worker holds only the models its conversations chose. For an auditor's or Oracle's model of its own, an
// empty conversation that chose it is registered and archived at once; the audit's own conversation stays as it is, as
// Roam would give a registered one other tools.
import { type BACKGROUND_CONTEXT, withTicks } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import { chord, type ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import type { OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";

/** How long a chosen model may take to reach the session's worker. */
const LOADS_MS = 10_000;

export async function useModel(api: ToolExecutionApi, harness: OpenHarness, provider: string, modelId: string, thinking: string | undefined, context: typeof BACKGROUND_CONTEXT): Promise<{ provider: string; modelId: string }> {
	const all = api.models.getProviders();
	const having = all.filter((each) => api.models.getModel(each.id, modelId));
	const named = (each: { id: string; name: string }) => each.id === provider || each.name.toLowerCase() === provider.toLowerCase();
	const found = having.find(named) ?? having[0];
	if (found) return { provider: found.id, modelId };
	const chosen = all.find(named);
	const agent = harness.objects?.agent;
	const spawn = agent && withTicks(agent, "spawn");
	const archive = agent && withTicks(agent, "archive");
	if (!chosen || !spawn || !archive) return { provider, modelId };
	const holder = await api.commit(async (tx) => (await tx.createConversation({ ownership: { kind: "task", taskId: api.taskId } })).id, context);
	const conversation = conversationKey(holder);
	// A choice says how much the model thinks: what was asked for, else what the agent calling does.
	const model = { provider: chosen.id, model: modelId, thinking: thinking ?? (await api.agent(context)).thinkingLevel ?? "off" };
	await chord((ctx) => spawn.addAgent!({ conversation, name: `Model ${modelId} (${holder})`.slice(0, 200), model: model as never }, ctx), context);
	// `api.models` is read anew each time: it takes the model once its definition is in.
	for (const end = Date.now() + LOADS_MS; !api.models.getModel(chosen.id, modelId) && Date.now() < end && !context.abortSignal?.aborted; ) {
		await harness.ready(context);
		await new Promise((next) => setTimeout(next, 50));
	}
	await chord((ctx) => archive.archiveAgent!({ conversation, archived: true }, ctx), context);
	return { provider: chosen.id, modelId };
}
