// What the Roam plugin's facets share. Data only.
import { arr, method, obj, opt, participant, Server, Session, SessionId, str, unknown, WorkspaceId } from "@earendil-works/pi-roam/v1";
import { goalPlugin } from "./plugin.ts";

/**
 * A question a goal tool asks, shown as a card under the tool call that asked. Roam keeps one request of a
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
		// The card's heading; the form shows the rest.
		describe: ({ question }) => question.split("\n")[0]!,
		waiting: "Waiting for an answer",
	}),
);

/** A line of the plugin's own in the chat: what a drafting message asks for, where a turn was stopped. */
export const Note = goalPlugin.entry<{ title: string }>("note");

/** A chat pi has in the session's folder. */
export type PiChat = { file: string; title: string };

/** Makes a Roam session for each pi chat that has none, beside the session that found them. */
export const ChatsRemote = goalPlugin.remote("chats", {
	version: 1,
	params: { session: SessionId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: { open: method(obj({ chats: arr(obj({ file: str(), title: str() })), start: unknown() }), unknown()) },
});

/** The same for a place nobody has a session in yet, such as a folder just added: looked at from its new-session screen. */
export const PlaceChatsRemote = goalPlugin.remote("place-chats", {
	version: 1,
	params: { workspace: WorkspaceId },
	hostAddress: () => Server(),
	admission: obj({}),
	state: {},
	methods: { open: method(obj({ location: unknown() }), unknown()) },
});

/**
 * A session's goal, served by its worker to the page: `snapshot` is pi's goal dashboard model (`GoalRpcSnapshot`), and
 * `action` runs one of its controls, without a model request.
 */
export const GoalRemote = goalPlugin.remote("goal", {
	version: 1,
	params: { session: SessionId },
	hostAddress: ({ session }) => Session({ session }),
	admission: obj({}),
	state: { snapshot: unknown() },
	methods: {
		/** A goal-rpc action (`pause`, `resume`, `auditor.on`, `command`...), answered with what it said. */
		action: method(obj({ name: str(), params: opt(unknown()) }), unknown()),
	},
	ticks: { read: { gives: ["snapshot"] }, send: { gives: ["action"] } },
});

/** What `action` answers: what went wrong, if anything, and what the command said. */
export type ActionAnswer = { readonly error?: string; readonly notices: string[]; readonly chats?: PiChat[]; readonly start?: unknown };

/** One row of the settings form. `paths` are what it writes in a settings file: two for a provider and a model. */
export type SettingField = {
	key: string;
	label: string;
	section: string;
	kind: "boolean" | "number" | "choice" | "model" | "verify";
	paths: string[][];
	value: string;
	/** Which files set it. */
	set: { project: boolean; global: boolean };
	choices?: string[];
	help?: string;
	/** Hidden until the person opens the advanced settings. */
	advanced?: boolean;
	/** A switch that writes the opposite of what it shows. */
	inverted?: boolean;
	/** An environment variable that overrides it, so it can't be changed here. */
	env?: string;
	trusted?: boolean;
};
