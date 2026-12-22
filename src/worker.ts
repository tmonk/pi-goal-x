// pi-goal-x on a Pi Roam session's worker: the goal tools, and the hook that keeps an active goal going. It is one
// extension for every conversation; a conversation without a goal is left alone.
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { defineExtension, GenerationTask, hook, type ConversationId, type Extension } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins } from "@earendil-works/pi-roam/v1/worker/harness";
import { continuation } from "./continue.ts";
import { goalPlugin } from "./plugin.ts";
import { goalTools } from "./tools.ts";

/** When the user last stopped each conversation. */
const stopped = new Map<ConversationId, number>();

const extension: Extension = defineExtension({
	name: goalPlugin.name,
	tools: goalTools(() => [extension]),
	hooks: [
		hook(GenerationTask, {
			onYield: async (answer, api, context) => {
				const text = await continuation(api, answer, stopped.get(api.conversationId) ?? -1, context);
				return text === undefined ? undefined : { kind: "continue", continue: text };
			},
			onRunEnd: (end, api) => {
				const aborted = end.kind === "unanswered" ? end.reason === "aborted" : end.cut === "aborted";
				if (aborted) stopped.set(api.conversationId, api.now());
			},
		}),
	],
});

export default defineFacet((_host, self) => {
	self.contribute(HarnessPlugins, [extension]);
});
