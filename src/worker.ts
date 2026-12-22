// pi-goal-x on a Pi Roam session's worker. The goal core is the one pi uses (extensions/); this file is Roam's side of
// it: Durable's tools and hooks, what is saved, and where the goal's files are.
import { existsSync } from "node:fs";
import { BACKGROUND_CONTEXT, defineFacet, contribute, reportError, type JsonValue } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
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
import { createDialogs } from "./dialogs.ts";
import { goalPlugin } from "./plugin.ts";

const { assistantTurnTokens, checkpointTriggerPrompt, createGoalCore, goalPrompt, loadGoalSettings, registerCoreTools, registerTaskTools, runGoalCompletionFlow } =
	built as typeof import("./core.ts");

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
	const entries: Entry[] = [];
	const tools = new Map<string, Tool>();
	const listeners = new Map<string, Set<(data: unknown) => void>>();

	const save = () => {
		const stored = JSON.parse(JSON.stringify(entries)) as JsonValue;
		writing = writing
			.then(() => harness()?.durable.commit(async (tx) => void ((await tx.doc(SessionDoc, MAIN)).entries = stored), BACKGROUND_CONTEXT))
			.catch((error) => reportError("pi-goal-x: saving the session", error, BACKGROUND_CONTEXT));
	};

	// What the core asks of its host. Roam continues a run itself, so messages the core would send go nowhere.
	const host = {
		registerTool: (tool: Tool) => void tools.set(tool.name, tool),
		appendEntry(customType: string, data: unknown) {
			entries.push({ type: "custom", customType, data });
			save();
		},
		sendMessage: () => {},
		sendUserMessage: () => {},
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
		isIdle: () => false,
		hasPendingMessages: () => false,
		signal: undefined,
		abort: () => {},
		getContextUsage: () => undefined,
	});

	const core = createGoalCore(host as never, { runCompletionAuditor: runAudit as never });
	registerCoreTools(core, { runGoalCompletionFlow });
	registerTaskTools(core);
	// The dashboard is terminal drawing. A tool call has someone to ask (`hasUI`), but nothing to draw on.
	core.view.update = () => {};
	core.view.clear = () => {};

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
				if (!main(api) || !(await ready(context))) return undefined;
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
				return { kind: "continue" as const, continue: checkpointTriggerPrompt(goal.id) };
			},
			onRunEnd: async (end, api, context) => {
				if (!main(api)) return;
				worked = false;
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

	return {
		extension,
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
	contribute(facetHost, goalPlugin.id("harness"), (part) => {
		const open = part.registry(SessionHarness);
		session.attach(() => open.value, part.registry(WorkerRuntime).value.session);
	});
});
