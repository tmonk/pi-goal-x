// What the Roam plugin's facets share. Data only.
import { arr, obj, opt, participant, str } from "@earendil-works/pi-roam/v1";
import { goalPlugin } from "./plugin.ts";

/**
 * A question the extension asks in a dialog, shown as a card under the tool call that asked. Roam keeps one request of a
 * type for each tool call, so a call that asks several questions in a row needs one type for each.
 */
export const DIALOGS = Array.from({ length: 12 }, (_, index) =>
	goalPlugin.request(`question-${index}`, {
		version: 1,
		input: obj({ question: str(), choices: opt(arr(str())) }),
		answer: obj({ text: str() }),
		raisedBy: "agents",
		workerRaise: true,
		// The waiting tool call learns the answer itself, so it starts no turn of its own.
		notice: false,
		answeredBy: { atLeast: participant },
		title: "Goal",
		describe: ({ question }) => question,
		waiting: "Waiting for an answer",
	}),
);
