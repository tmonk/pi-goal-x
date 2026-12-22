// pi's settings name a provider as pi does ("anthropic"). In Pi Roam a provider is one the person added, with an id of
// its own, so a name Roam does not know means: whichever of their providers has that model. The same settings file then
// works in both.
import type { ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";

export function roamModel(api: ToolExecutionApi, provider: string, modelId: string): { provider: string; modelId: string } {
	if (api.models.getModel(provider, modelId)) return { provider, modelId };
	const having = api.models.getProviders().filter((each) => api.models.getModel(each.id, modelId));
	const named = having.find((each) => each.name.toLowerCase() === provider.toLowerCase()) ?? having[0];
	return { provider: named?.id ?? provider, modelId };
}
