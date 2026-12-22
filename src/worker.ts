// pi-goal-x on a Pi Roam session's worker. The goal core is the one pi uses (extensions/); this file is Roam's side of
// it: Durable's tools and hooks, what is saved, and where the goal's files are.
import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { BACKGROUND_CONTEXT, contribute, defineFacet, reportError, until, type JsonValue } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	admitBySessionAccess,
	defineDoc,
	defineExtension,
	GenerationTask,
	hook,
	ROOT_CONVERSATION_ID,
	WorkerRuntime,
	type ConversationId,
	type Extension,
	type ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness, type OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
// Built by scripts/build-roam.mjs from src/core.ts, which gives it its types.
// @ts-ignore
import * as built from "../dist/roam/core.js";
import { type AuditCall, runAudit } from "./auditor.ts";
import { type ActionAnswer, GoalRemote } from "./contract.ts";
import { createDialogs } from "./dialogs.ts";
import { goalPlugin } from "./plugin.ts";

const {
	assistantTurnTokens,
	buildGoalRpcSnapshot,
	createGoalCore,
	goalCommandInvoker,
	goalPrompt,
	loadGoalSettings,
	registerCoreTools,
	registerTaskTools,
	runGoalAction,
	runGoalCompletionFlow,
} = built as typeof import("./core.ts");

/** What starts the next run of a goal. The goal itself is added to every request. */
const CONTINUE = "Continue the goal.";

/** The commands the page may run. It asks the person first where one destroys something. */
const PAGE_COMMANDS = new Set(["goal-direct", "sisyphus-direct", "goal-clear"]);

type Context = typeof BACKGROUND_CONTEXT;
type Entry = { type: "custom"; customType: string; data: unknown };
type Tool = {
	name: string;
	description: string;
	promptGuidelines?: string[];
	parameters: object;
	executionMode?: "sequential" | "parallel";
	prepareArguments?(args: unknown): unknown;
	execute(callId: string, args: unknown, signal: AbortSignal | undefined, onUpdate: undefined, ctx: unknown): Promise<{ content: unknown; details?: unknown; isError?: boolean; terminate?: boolean }>;
};

/** The core's session entries (which goal is focused), saved with the conversation. */
const SessionDoc = defineDoc<any>({
	kind: goalPlugin.id("session"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: () => ({ entries: [] }),
	checkpointWhen: () => true,
});

/** A goal belongs to the session's main conversation; subagents have none, as pi's delegated sessions. */
const MAIN = ROOT_CONVERSATION_ID;

function createSession() {
	let harness: () => OpenHarness | undefined = () => undefined;
	let sessionId = "";
	let cwd = "";
	let loaded: Promise<void> | undefined;
	let writing: Promise<unknown> = Promise.resolve();
	/** Whether the run used a tool since it last continued: an answer alone is not progress. */
	let worked = false;
	/** Whether a run is under way. */
	let running = false;
	const entries: Entry[] = [];
	const tools = new Map<string, Tool>();
	const listeners = new Map<string, Set<(data: unknown) => void>>();
	/** Who shows the goal: told whenever it may have changed. */
	const watchers = new Set<() => void>();
	const changed = () => watchers.forEach((tell) => tell());

	/** Puts a message of the plugin's own in front of the agent, which starts a run if none is under way. */
	const submit = (text: string) => {
		const author = { kind: "plugin" as const, plugin: goalPlugin.name, name: "Goal" };
		void harness()
			?.submit(conversationKey(MAIN), { text, author, requestId: randomUUID(), whenBusy: "followUp" }, BACKGROUND_CONTEXT)
			.catch((error: unknown) => reportError("pi-goal-x: continuing the goal", error, BACKGROUND_CONTEXT));
	};

	const save = () => {
		const stored = JSON.parse(JSON.stringify(entries)) as JsonValue;
		writing = writing
			.then(() => harness()?.durable.commit(async (tx) => void ((await tx.doc(SessionDoc, MAIN)).entries = stored), BACKGROUND_CONTEXT))
			.catch((error) => reportError("pi-goal-x: saving the session", error, BACKGROUND_CONTEXT));
	};

	// What the core asks of its host. A run in progress is continued by `onYield`; what the core sends starts one.
	const host = {
		registerTool: (tool: Tool) => void tools.set(tool.name, tool),
		appendEntry(customType: string, data: unknown) {
			entries.push({ type: "custom", customType, data });
			save();
		},
		sendMessage(message: { content: unknown }, options?: { triggerTurn?: boolean }) {
			// The core's own words are a tag for pi, which hides it. Here the message shows in the chat.
			if (options?.triggerTurn) submit(CONTINUE);
		},
		sendUserMessage: (text: string) => submit(text),
		on: () => {},
		events: {
			on(channel: string, listener: (data: unknown) => void) {
				const set = listeners.get(channel) ?? new Set();
				listeners.set(channel, set.add(listener));
				return () => void set.delete(listener);
			},
			emit(channel: string, data: unknown) {
				for (const listener of [...(listeners.get(channel) ?? [])]) listener(data);
			},
		},
		getActiveTools: () => [],
		setActiveTools: () => {},
		getCommands: () => [],
	};
	const ui = {
		notify: () => {},
		setStatus: () => {},
		setWidget: () => {},
		setWorkingVisible: () => {},
		onTerminalInput: () => () => {},
		select: async () => undefined,
		confirm: async () => false,
		input: async () => undefined,
	};
	/** What the core sees of the host. Only a tool call has someone to ask. */
	const ctx = (audit?: AuditCall, dialogs?: ReturnType<typeof createDialogs>) => ({
		audit,
		cwd,
		mode: "rpc",
		hasUI: dialogs !== undefined,
		ui: { ...ui, ...dialogs?.ui },
		sessionManager: { getBranch: () => entries, getEntries: () => entries, getSessionId: () => sessionId, getSessionFile: () => undefined },
		isIdle: () => !running,
		hasPendingMessages: () => false,
		signal: undefined,
		abort: () => {},
		getContextUsage: () => undefined,
	});

	const core = createGoalCore(host as never, { runCompletionAuditor: runAudit as never });
	registerCoreTools(core, { runGoalCompletionFlow });
	registerTaskTools(core);
	// The dashboard is terminal drawing. A tool call has someone to ask (`hasUI`), but nothing to draw on.
	core.view.update = changed;
	core.view.clear = changed;
	const command = goalCommandInvoker(core as never);
	core.invokeGoalCommand = command;

	/**
	 * Where the conversation works, the first time its saved focus, and the goal's file as it is now. False when it has
	 * no folder on this computer: goals are files in the project, which the core reads and writes here.
	 */
	const ready = async (context: Context) => {
		const location = (await harness()?.location(conversationKey(MAIN), context)) as { folder?: string } | undefined;
		if (!location?.folder || !existsSync(location.folder)) return false;
		cwd = location.folder;
		await (loaded ??= (async () => {
			const saved = await harness()?.durable.snapshot(SessionDoc, MAIN, context);
			if (saved) entries.push(...(JSON.parse(JSON.stringify(saved.entries)) as Entry[]));
			await core.focus.load(ctx() as never);
		})());
		core.reconcileFocusedGoalFromDisk(ctx() as never);
		return true;
	};

	const main = (api: { conversationId: ConversationId }) => api.conversationId === MAIN;
	const active = () => (core.state.goal?.status === "active" && core.state.goal.autoContinue ? core.state.goal : undefined);

	const hooks = [
		hook(GenerationTask, {
			beforeRequest: async (request, api, context) => {
				if (!main(api)) return undefined;
				running = true;
				if (!(await ready(context))) return undefined;
				const goal = active();
				if (!goal) return undefined;
				core.progress.begin();
				const text = goalPrompt(goal, loadGoalSettings(cwd));
				return { messages: [...request.messages, { role: "user" as const, content: text, timestamp: 0 }] };
			},
			afterResponse: async (message, api, context) => {
				if (!main(api)) return;
				if (message.content.some((part) => part.type === "toolCall")) worked = true;
				if (!(await ready(context))) return;
				core.progress.chargeTokens(ctx() as never, assistantTurnTokens(message));
			},
			onYield: async (_answer, api, context) => {
				if (!main(api) || !(await ready(context))) return undefined;
				const goal = active();
				if (!goal || !worked) return undefined;
				worked = false;
				return { kind: "continue" as const, continue: CONTINUE };
			},
			onRunEnd: async (end, api, context) => {
				if (!main(api)) return;
				worked = false;
				running = false;
				changed();
				const stopped = end.kind === "unanswered" ? end.reason === "aborted" : end.cut === "aborted";
				if (!stopped || !(await ready(context))) return;
				core.lifecycle.pause(ctx() as never);
				await writing;
			},
		}),
	];

	const durable = (definition: Tool) => ({
		name: definition.name,
		description: [definition.description, ...(definition.promptGuidelines ?? [])].join(" "),
		parameters: definition.parameters as never,
		executionMode: definition.executionMode,
		prepareArguments: definition.prepareArguments as never,
		replay: definition.name === "get_goal" ? ("safe" as const) : undefined,
		// Offered to the model as a tool of its own, not only from code.
		direct: true as const,
		async execute(args: unknown, api: ToolExecutionApi, context: Context) {
			const refuse = (text: string) => ({ output: [{ type: "text" as const, text }], isError: true });
			if (!main(api)) return refuse("Goals belong to the session's main conversation.");
			if (!(await ready(context))) return refuse("Goals need a session that works in a folder on the server's computer.");
			const dialogs = createDialogs(api, context);
			const call = ctx({ api, context, harness: harness()! }, dialogs);
			const result = await definition.execute(api.callId, args, context.abortSignal, undefined, call).catch((error: unknown) => {
				if (!dialogs.parked()) throw error;
				return undefined;
			});
			await writing;
			changed();
			const park = dialogs.parked();
			if (park || !result) return park!;
			return {
				output: result.content as { type: "text"; text: string }[],
				...(result.details === undefined ? {} : { details: JSON.parse(JSON.stringify(result.details)) as JsonValue }),
				...(result.isError ? { isError: true } : {}),
				// As in pi, completing a goal ends the run. Other tools' requests to end one do not: here nothing restarts it.
				...(result.terminate && (args as { status?: string }).status === "complete" ? { control: { terminate: true } } : {}),
			};
		},
	});

	const extension: Extension = defineExtension({ name: goalPlugin.name, tools: [...tools.values()].map(durable), hooks });

	/** The goal as the page shows it. */
	const snapshot = async (context: Context): Promise<JsonValue> => {
		const is = await ready(context);
		if (!is) return null;
		const made = JSON.parse(JSON.stringify(buildGoalRpcSnapshot(core as never, ctx() as never))) as JsonValue;
		return made;
	};

	/** A control pressed on the page. */
	const act = async (name: string, params: Record<string, unknown>, context: Context): Promise<ActionAnswer> => {
		const notices: string[] = [];
		if (!(await ready(context))) return { error: "Goals need a session that works in a folder on the server's computer.", notices };
		if (name === "command" && !PAGE_COMMANDS.has(String(params.id))) return { error: "That command is not available on this page.", notices };
		// The page asked the person already, so a command's own question gets the answer that goes ahead.
		const call = { ...ctx(), hasUI: true, ui: { ...ui, notify: (text: string) => void notices.push(text), select: async (_title: string, options: string[]) => options.at(-1), confirm: async () => true } };
		const result = await runGoalAction(core as never, call as never, name, params);
		await writing;
		changed();
		return result.ok ? { notices } : { error: result.error.message, notices };
	};

	return {
		extension,
		snapshot,
		act,
		watch(tell: () => void) {
			watchers.add(tell);
			return () => void watchers.delete(tell);
		},
		attach(open: () => OpenHarness | undefined, session: string) {
			harness = open;
			sessionId = session;
		},
	};
}

export default defineFacet((facetHost, self) => {
	// A session has a worker process of its own, as it has a pi process of its own.
	const session = createSession();
	self.contribute(HarnessPlugins, [session.extension]);
	facetHost.serve(
		GoalRemote,
		(_params, _principal, _admitted, object) => {
			const shown = object.writable<JsonValue>(null);
			let reading = Promise.resolve();
			const read = () => {
				reading = reading
					.then(async () => (await open(BACKGROUND_CONTEXT), shown.set(await session.snapshot(BACKGROUND_CONTEXT))))
					.catch((error: unknown) => {
						// Also reached once the page is gone: stop telling it.
						stop();
						if ((error as { code?: string }).code !== "released") reportError("pi-goal-x: showing the goal", error, BACKGROUND_CONTEXT);
					});
			};
			const view = object.derive([shown], ([value]) => value);
			const opened = object.registry(SessionHarness);
			/** The page can ask before the session's harness is open. */
			const open = async (context: Context) => void (await (await until(opened, (value) => value !== undefined, context))!.ready(context));
			const stop = session.watch(read);
			read();
			return {
				snapshot: () => view,
				action: async ({ name, params }, context) => (await open(context), session.act(name, (params ?? {}) as Record<string, unknown>, context)),
			};
		},
		{ admit: admitBySessionAccess(GoalRemote) },
	);
	contribute(facetHost, goalPlugin.id("harness"), (part) => {
		const open = part.registry(SessionHarness);
		session.attach(() => open.value, part.registry(WorkerRuntime).value.session);
	});
});
