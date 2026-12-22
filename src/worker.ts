// pi-goal-x on a Pi Roam session's worker. The extension itself runs here (dist/roam/engine.js, built from
// extensions/), behind pi's API as src/host/pi.ts gives it. This file connects that to Durable: its hooks become pi's
// events, its tools Durable's tools, and what the extension sends becomes an input of the session.
import { homedir } from "node:os";
import { BACKGROUND_CONTEXT, contribute, defineFacet, reportError, type JsonValue } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	defineDoc,
	defineExtension,
	GenerationTask,
	hook,
	ROOT_CONVERSATION_ID,
	ToolTask,
	WorkerRuntime,
	type ConversationId,
	type Extension,
	type HookApi,
	type Message,
	raiseAsAgents,
	RequestSettled,
	type ToolExecutionApi,
	type ToolPark,
	withRequestInvocation,
} from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness, type OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
// Built by scripts/build-roam.mjs; it has no types of its own.
// @ts-ignore
import goalExtension from "../dist/roam/engine.js";
import { DIALOGS } from "./contract.ts";
import { fromPi, saidText, toPi } from "./host/messages.ts";
import { createPiHost, type Ask, type CustomEntry, type PiTool, type Sent } from "./host/pi.ts";
import { goalPlugin } from "./plugin.ts";

type Context = typeof BACKGROUND_CONTEXT;
type Custom = NonNullable<Sent["custom"]>;

/** What the adapter keeps of a conversation: the extension's session entries and how to read its inputs. */
type Saved = {
	entries: CustomEntry[];
	/** The extension's own messages, by their text. */
	sent: Record<string, Custom>;
	/** What the model reads in place of a typed command, by the input's time. */
	rewrites: Record<string, string>;
	/** The newest input already told to the extension. */
	handled: string;
};
const empty = (): Saved => ({ entries: [], sent: {}, rewrites: {}, handled: "" });
const SavedDoc = defineDoc<any>({
	kind: goalPlugin.id("session"),
	version: 1,
	scope: "conversation",
	history: "latest",
	fork: "initial",
	initial: empty,
	checkpointWhen: () => true,
});

/** The extension works on the session's main conversation; subagents have no goal, as pi's delegated sessions. */
const MAIN = ROOT_CONVERSATION_ID;

function createSession() {
	let harness: () => OpenHarness | undefined = () => undefined;
	let sessionId = "";
	let saved: Saved = empty();
	let cwd = homedir();
	let model: { provider: string; id: string } | undefined;
	let running = false;
	let aborted: AbortSignal | undefined;
	/** While a typed command runs: what it sends goes into the request at hand. */
	let capture: { sent: Sent[]; notices: string[] } | undefined;
	let starting: Promise<void> | undefined;
	let writing: Promise<unknown> = Promise.resolve();
	let requests = 0;

	const save = () => {
		writing = writing.then(() => harness()?.durable.commit(async (tx) => {
			Object.assign(await tx.doc(SavedDoc, MAIN), JSON.parse(JSON.stringify(saved)));
		}, BACKGROUND_CONTEXT)).catch((error) => reportError("pi-goal-x: saving the session", error, BACKGROUND_CONTEXT));
	};

	const submit = async (message: Sent) => {
		const open = harness();
		if (!open) return;
		await open.submit(conversationKey(MAIN), {
			text: message.text,
			requestId: `${goalPlugin.name}:${crypto.randomUUID()}`,
			author: { kind: "plugin", plugin: goalPlugin.name, name: "Goal" },
			whenBusy: message.deliverAs === "steer" ? "steer" : "followUp",
		}, BACKGROUND_CONTEXT);
	};

	const host = createPiHost({ getSessionId: () => sessionId }, {
		cwd: () => cwd,
		model: () => model,
		isIdle: () => !running,
		signal: () => aborted,
		abort: () => void harness()?.durable.conversation(MAIN, BACKGROUND_CONTEXT).then((conversation) => conversation?.abort(BACKGROUND_CONTEXT)),
		send(message) {
			if (message.custom) saved.sent[message.text] = message.custom;
			save();
			if (capture) capture.sent.push(message);
			// A message that starts no turn has nowhere to show yet.
			else if (message.triggerTurn || running) void submit(message).catch((error) => reportError("pi-goal-x: sending", error, BACKGROUND_CONTEXT));
		},
		notify: (text) => void capture?.notices.push(text),
		saveEntry(entry) {
			saved.entries.push(entry);
			save();
		},
	});
	goalExtension(host.pi);

	/** Where the conversation works, and the first time, what was saved and pi's session_start. */
	const ready = async (context: Context) => {
		const location = (await harness()?.location(conversationKey(MAIN), context)) as { folder?: string } | undefined;
		cwd = location?.folder ?? cwd;
		await (starting ??= (async () => {
			const open = harness();
			const stored = await open?.durable.snapshot(SavedDoc, MAIN, context);
			if (stored) saved = { ...empty(), ...JSON.parse(JSON.stringify(stored)) };
			host.restore(saved.entries);
			await host.emit("session_start", { reason: "startup" });
		})());
	};

	/** The input that starts or steers this request, told to the extension once. */
	const input = async (messages: readonly Message[]) => {
		const last = messages.findLast((message) => message.role === "user");
		if (!last || String(last.timestamp) === saved.handled) return;
		saved.handled = String(last.timestamp);
		const said = saidText(last).trim();
		const custom = saved.sent[said];
		const command = /^\/(\S+)\s*([\s\S]*)$/.exec(said);
		const run = command && !custom ? host.commands.get(command[1]!) : undefined;
		if (run) {
			capture = { sent: [], notices: [] };
			try {
				await run.handler(command![2]!, host.context());
				// The extension queues a goal's first turn on a timer.
				await new Promise((resolve) => setTimeout(resolve, 50));
			} catch (error) {
				capture.notices.push(String(error));
			}
			const turns = capture.sent.filter((message) => message.triggerTurn);
			saved.rewrites[String(last.timestamp)] = turns.length
				? turns.map((message) => message.text).join("\n\n")
				: `The user ran the command ${said}. It has been carried out${capture.notices.length ? `: ${capture.notices.join(" ")}` : "."} Tell them the result in one line and do nothing else.`;
			const first = turns[0]?.custom;
			if (first) saved.sent[saved.rewrites[String(last.timestamp)]!] = first;
			capture = undefined;
			await host.emit("agent_start", {});
			await host.emit("message_start", { message: first ? { role: "custom", content: turns[0]!.text, ...first } : { role: "user", content: said } });
		} else {
			await host.emit("before_agent_start", { prompt: said, systemPrompt: "", ...(custom ? { messageType: "custom", message: { role: "custom", content: said, ...custom } } : {}) });
			await host.emit("agent_start", {});
			await host.emit("message_start", { message: custom ? { role: "custom", content: said, ...custom } : { role: "user", content: said } });
		}
		save();
	};

	const main = (api: { conversationId: ConversationId }) => api.conversationId === MAIN;

	const hooks = [
		hook(GenerationTask, {
			beforeRequest: async (request, api, context) => {
				if (!main(api)) return undefined;
				await ready(context);
				running = true;
				aborted = undefined;
				model = ((await api.agent(context)) as { model?: { provider: string; id: string } }).model;
				await input(request.messages);
				await host.emit("turn_start", { turnIndex: requests++, timestamp: Date.now() });
				let messages = toPi(request.messages, saved.sent, saved.rewrites);
				await host.emit("context_with_system", { messages }, undefined, (result) => {
					messages = (result as { messages?: typeof messages }).messages ?? messages;
				});
				return { messages: fromPi(messages) };
			},
			afterResponse: async (message, api) => {
				if (!main(api)) return;
				await host.emit("message_end", { message });
				if (!message.content.some((part) => part.type === "toolCall")) await host.emit("turn_end", { message, toolResults: [], turnIndex: requests });
			},
			onRunEnd: async (end, api, context) => {
				if (!main(api)) return;
				const stopped = end.kind === "unanswered" ? end.reason === "aborted" : end.cut === "aborted";
				const page = end.first === undefined ? [] : (await api.entries({ order: "ascending", minEntryId: end.first }, 500, undefined, context)).items;
				const messages = page.flatMap((entry) => entry.model ?? []);
				running = false;
				aborted = stopped ? AbortSignal.abort() : undefined;
				await host.emit("agent_end", { messages });
				await host.emit("agent_settled", { aborted: stopped });
				aborted = undefined;
			},
		}),
		hook(ToolTask, {
			beforeTool: async (call, api, context) => {
				if (!main(api)) return undefined;
				await ready(context);
				let block: string | undefined;
				await host.emit("tool_call", { toolName: call.name, toolCallId: call.id, input: call.arguments }, undefined, (result) => {
					const answer = result as { block?: boolean; reason?: string };
					if (answer.block) block = answer.reason ?? "Blocked.";
				});
				return block === undefined ? undefined : { block };
			},
			afterTool: async (call, result, api) => {
				if (!main(api)) return undefined;
				await host.emit("tool_execution_end", { toolName: call.name, toolCallId: call.id, result, isError: result.isError === true });
				return undefined;
			},
		}),
	];

	const tool = (definition: PiTool) => ({
		name: definition.name,
		description: [definition.description, ...(definition.promptGuidelines ?? [])].join(" "),
		parameters: definition.parameters as never,
		executionMode: definition.executionMode,
		prepareArguments: definition.prepareArguments as never,
		replay: definition.name === "get_goal" ? ("safe" as const) : undefined,
		// Offered to the model as a tool of its own, not only from code.
		direct: true as const,
		async execute(args: unknown, api: ToolExecutionApi, context: Context) {
			if (!main(api)) return { output: [{ type: "text" as const, text: "Goals belong to the session's main conversation." }], isError: true };
			await ready(context);
			// A question that has no answer yet parks the call, and the extension's promise is left unsettled: once
			// answered, the call runs again from the start and reads each answer from its request.
			let park!: (park: ToolPark) => void;
			const parked = new Promise<ToolPark>((resolve) => (park = resolve));
			let asked = 0;
			const ask: Ask = async (question, choices) => {
				const type = DIALOGS[asked++];
				if (!type) return undefined;
				const invocation = withRequestInvocation({ conversationId: api.conversationId, callId: api.callId, taskId: api.taskId }, context);
				const input = { question, ...(choices ? { choices } : {}) };
				const receipt = await raiseAsAgents(type, { input, why: "The goal is waiting for you." }, invocation);
				const settled = await api.readSignal(RequestSettled, receipt.request, context);
				if (settled?.kind === "value") {
					const { status, result } = settled.value;
					return status === "resolved" ? (result as { text: string }).text : undefined;
				}
				if (receipt.status !== "open" && receipt.status !== "resolved") return undefined;
				park({ kind: "sleep", signals: [RequestSettled.key(receipt.request)] });
				return new Promise<never>(() => {});
			};
			const result = await Promise.race([definition.execute(api.callId, args, context.abortSignal, undefined, host.context(ask)), parked]);
			await writing;
			if ("kind" in result) return result;
			return {
				output: result.content as { type: "text"; text: string }[],
				...(result.details === undefined ? {} : { details: JSON.parse(JSON.stringify(result.details)) as JsonValue }),
				...(result.isError ? { isError: true } : {}),
				...(result.terminate ? { control: { terminate: true } } : {}),
			};
		},
	});

	const extension: Extension = defineExtension({ name: goalPlugin.name, tools: [...host.tools.values()].map(tool), hooks });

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
