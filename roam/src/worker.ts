// pi-goal-x on a Pi Roam session's worker. The goal core is the one pi uses (extensions/); this file is Roam's side of
// it: Durable's tools and hooks, what is saved, and where the goal's files are.
import { createHash, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BACKGROUND_CONTEXT, contribute, defineFacet, withCancel, type RequestId, reportError, type SessionId, SessionRequestWrites, until, type JsonValue } from "@earendil-works/pi-roam/v1";
import { conversationKey } from "@earendil-works/pi-roam/v1/harness";
import {
	chord,
	admitBySessionAccess,
	defineDoc,
	defineExtension,
	defineTask,
	CompactionTask,
	GenerationTask,
	hook,
	NodeExecutionEnv,
	ROOT_CONVERSATION_ID,
	ToolTask,
	WorkerRuntime,
	withChordHost,
	type ConversationId,
	type Extension,
	type TaskId,
	type ToolExecutionApi,
} from "@earendil-works/pi-roam/v1/worker";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import { HarnessPlugins, SessionHarness, type OpenHarness } from "@earendil-works/pi-roam/v1/worker/harness";
// Built by scripts/build-roam.mjs from src/core.ts, which gives it its types.
// @ts-ignore
import * as built from "../dist/core.js";
import { type AuditCall, runAudit } from "./auditor.ts";
import { COMMANDS } from "./names.ts";
import { goalTitle, type Here, hasPi, type Link, linkPi, newPiChats, piRun, sync } from "./chats.ts";
import { type ActionAnswer, GoalRemote, Note } from "./contract.ts";
import { createDialogs } from "./dialogs.ts";
import { settingsFields } from "./settings.ts";
import { Machine } from "./machine.ts";
import { runOracle } from "./oracle.ts";
import { goalPlugin } from "./plugin.ts";

const {
	activeDraft,
	archiveCompletedGoal,
	assistantTurnTokens,
	buildGoalRpcSnapshot,
	createGoalCore,
	goalCommandInvoker,
	goalStorageContext,
	invalidateGoalPoolCache,
	trustVerifyCommand,
	onGoalLedgerEvents,
	sendOutbound,
	gateToolCall,
	goalContextParts,
	shouldArmPostCompactReminder,
	loadGoalSettings,
	registerCoreTools,
	registerDraftingTools,
	registerTaskTools,
	rehydrateDraft,
	savedDraft,
	runGoalAction,
	runGoalCompletionFlow,
	runVerifyCommand,
} = built as typeof import("./core.ts");

/** What starts the next run of a goal. The goal itself is added to every request. */
const CONTINUE = "Continue the goal.";
/** Added to the next one after a pause cut a turn off: the agent sees only that its command was aborted. */
const CUT_OFF = "The person stopped your last turn, so what it cut off did not fail by itself.";
const CUT_ENTRY = "pi-goal-cut-off";

/** The commands the page may run. It asks the person first where one destroys something. */
const PAGE_COMMANDS = new Set(["goal", "sisyphus", "goal-tweak", "goal-cancel", "goal-pause", "goal-resume", "goal-unfocus", "goal-direct", "sisyphus-direct", "goal-clear"]);
/** The commands a person can type in the chat. Roam's `/` list is taken, so a short reply follows. */
const TYPED = new RegExp(`^/(${COMMANDS.join("|")})(?:\\s+([\\s\\S]*))?$`);
const TYPED_ENTRY = "pi-goal-typed";
/** A typed command that has run, and what goes to the model with it from then on. */
type Typed = { at: number | undefined; words?: string };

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
	initial: () => ({ entries: [], wake: null, card: null, chat: null }),
	checkpointWhen: () => true,
});

/** What every environment on the server's own computer goes by. */
const THIS_COMPUTER = new NodeExecutionEnv({ cwd: tmpdir() }).id;
const NO_FOLDER = "Goals need a session that works in a folder.";

/** A goal belongs to the session's main conversation; subagents have none, as pi's delegated sessions. */
const MAIN = ROOT_CONVERSATION_ID;

function createSession() {
	let harness: () => OpenHarness | undefined = () => undefined;
	let sessionId = "";
	let cwd = "";
	/** The goal files of a session that works on another machine; undefined when it works on this one. */
	let machine: Machine | undefined;
	/** Why the goal can't be read, after `ready` said no. */
	let unready = NO_FOLDER;
	/** The tool call under way, whose Stop also stops a verify command on another machine. */
	let calling: Context | undefined;
	let loaded: Promise<void> | undefined;
	let writing: Promise<unknown> = Promise.resolve();
	/** Set while a typed command runs: what the core would send then goes to the model with the typed message. */
	let captured: string[] | undefined;
	/** What the core sent to start the next run, until that run takes it. */
	let dispatch: unknown;
	/** Set while the core decides whether this run goes on, so it is continued rather than sent a message. */
	let yielding = false;
	/** Whether a run is under way. */
	let running = false;
	const entries: Entry[] = [];
	const tools = new Map<string, Tool>();
	const listeners = new Map<string, Set<(data: unknown) => void>>();
	/** Who shows the goal: told whenever it may have changed. */
	const watchers = new Set<() => void>();
	const changed = () => watchers.forEach((tell) => tell());

	/** The worker's host, which the harness's own contexts carry and reaching another machine needs. */
	let workerHost: Parameters<typeof withChordHost>[0];
	/** Runs `run` with a context of that kind, for work no tool call or hook lends one to. */
	const reaching = async <T>(run: (context: Context) => Promise<T>, from: Context = BACKGROUND_CONTEXT): Promise<T> => {
		const { context, cancel } = withCancel(withChordHost(workerHost, from));
		try {
			return await run(context);
		} finally {
			cancel();
		}
	};

	const cutOff = () => entries.findLast((entry) => entry.customType === CUT_ENTRY)?.data === true;

	/** Puts a message of the plugin's own in front of the agent, which starts a run if none is under way. */
	const submit = (text: string) => {
		// The core's drafting instructions are pages long: the agent reads them, the chat says what was asked for.
		const draft = text.startsWith("[GOAL ") ? activeDraft(core) : undefined;
		const asked = draft && (draft.mode === "tweak" ? "Revise the goal" : draft.mode === "sisyphus" ? "Draft a goal done in order" : "Draft a goal");
		const entry = draft && { kind: Note.kind, data: { title: [asked, draft.originalTopic].filter(Boolean).join(": ") } };
		if (text === CONTINUE && cutOff()) {
			text = `${CONTINUE} ${CUT_OFF}`;
			host.appendEntry(CUT_ENTRY, false);
		}
		const author = { kind: "plugin" as const, plugin: goalPlugin.name, name: "Goal" };
		void harness()
			?.submit(conversationKey(MAIN), { text, author, requestId: randomUUID(), whenBusy: "followUp", ...(entry && { entry }) }, BACKGROUND_CONTEXT)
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
		sendMessage(message: { customType?: string; details?: unknown }, options?: { triggerTurn?: boolean }) {
			if (!options?.triggerTurn) return;
			if (message.customType === "pi-goal-event") dispatch = message.details;
			// The core's own words are a tag for pi, which hides it. Here the message shows in the chat.
			if (yielding) return;
			if (captured) captured.push(CONTINUE);
			else submit(CONTINUE);
		},
		sendUserMessage: (text: string) => void (captured ? captured.push(text) : submit(text)),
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
		notify: (_text: string, _type?: string) => {},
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

	/** A verify command runs where the project is. */
	const runVerify = async (cwd: string, command: string, timeoutMs?: number, signal?: AbortSignal) => {
		if (!machine) return runVerifyCommand(cwd, command, timeoutMs, signal);
		let tail = "";
		const ran = await machine.env.exec(command, { cwd: machine.folder, timeout: (timeoutMs ?? 5 * 60_000) / 1000, onOutput: (text) => void (tail = (tail + text).slice(-2000)) }, calling ?? BACKGROUND_CONTEXT);
		const exitCode = ran.ok ? ran.value.exitCode : null;
		const timedOut = !ran.ok && ran.error.code === "timeout";
		return { ok: exitCode === 0, exitCode, timedOut, output: (ran.ok ? tail : `${tail}\n${ran.error.message}`).trim() };
	};

	const core = createGoalCore(host as never, { runCompletionAuditor: runAudit as never, runBlockerOracle: runOracle as never, runVerify });
	registerCoreTools(core, { runGoalCompletionFlow });
	registerTaskTools(core);
	registerDraftingTools(core);
	// The dashboard is terminal drawing. A tool call has someone to ask (`hasUI`), but nothing to draw on.
	core.view.update = changed;
	core.view.clear = changed;
	const command = goalCommandInvoker(core as never);
	core.invokeGoalCommand = command;
	/** A shell hook for a session on another machine runs there, with the event on standard input. */
	const elsewhere = (command: string, input: string, env: Record<string, string>, timeoutMs: number) => {
		const quote = (text: string) => `'${text.replaceAll("'", `'\\''`)}'`;
		const at = machine!;
		const set = Object.entries({ ...env, PI_GOAL_PROJECT: at.folder }).map(([name, value]) => `${name}=${quote(value)}`).join(" ");
		return at.env
			.exec(`export ${set}; printf %s ${quote(input)} | sh -c ${quote(command)}`, { cwd: at.folder, timeout: timeoutMs / 1000 }, BACKGROUND_CONTEXT)
			.then((ran) => (!ran.ok ? ran.error.message : ran.value.exitCode === 0 ? undefined : `${command} exited with code ${ran.value.exitCode}`));
	};
	/** Your module, shell hooks and sinks hear this session's goal events. */
	const outbound = (events: Parameters<typeof sendOutbound>[2], fresh = false) => {
		const now = loadGoalSettings(cwd);
		if (now.module || now.hooks || now.sinks) sendOutbound(core as never, ctx() as never, events, fresh, goalStorageContext(ctx() as never), machine && elsewhere);
	};
	// One process can hold several sessions, so each takes only its own events.
	onGoalLedgerEvents((events, from) => {
		if (from.sessionManager?.getSessionId() === sessionId) outbound(events);
	});

	core.scheduler.timer = { arm: (delay: number) => sleep(Date.now() + delay), cancel: () => sleep(undefined) };

	/**
	 * The core's one timer, as a Durable sleep: it outlives the worker, and a new one replaces it. What to do when it
	 * ends is in the goal file, so the core only has to look again.
	 */
	const GoalWake = defineTask<{ at: number }, { phase: "wait" } | { phase: "look" }, null>({
		name: goalPlugin.id("wake"),
		version: 1,
		initial: () => ({ phase: "wait" }),
		phases: {
			wait: (task, runtime, context) => runtime.sleepUntil(task.input.at, { phase: "look" }, context),
			look: async (_task, runtime, context) => {
				// This sleep is over: what the core does next must not try to stop it.
				await runtime.commit(async (tx) => void ((await tx.doc(SessionDoc, MAIN)).wake = null), context);
				if (await ready(context)) core.scheduler.schedule(ctx() as never);
				await saved();
				changed();
				await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
			},
		},
		abort: (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});

	/** Takes back a question nobody needs answered. Only the session's own work may, so it is a task. */
	const DropCard = defineTask<{ request: string }, { phase: "drop" }, null>({
		name: goalPlugin.id("drop-card"),
		version: 1,
		initial: () => ({ phase: "drop" }),
		phases: {
			drop: async (task, runtime, context) => {
				await chord(async (ctx) => (await ctx.get(SessionRequestWrites, { session: sessionId as SessionId })).withdraw({ request: task.input.request as RequestId }, ctx), context)
					// Answered in the meantime, or already closed.
					.catch((error: unknown) => reportError("pi-goal-x: closing a cancelled question", error, context));
				await runtime.commit(() => ({ status: "terminal", outcome: { status: "completed", result: null } }), context);
			},
		},
		abort: (_task, runtime, context) => runtime.commit(() => ({ status: "terminal", outcome: { status: "aborted" } }), context),
	});

	/** Replaces the sleep: none when `at` is undefined. */
	const sleep = (at: number | undefined) => {
		writing = writing
			.then(async () => {
				const durable = harness()?.durable;
				if (!durable) return;
				const last = (await durable.snapshot(SessionDoc, MAIN, BACKGROUND_CONTEXT))?.wake as TaskId<null> | null | undefined;
				// Not awaited: stopping it waits for the task. A sleep that has ended cannot be stopped, which is fine.
				if (last) void durable.abortTask(last, BACKGROUND_CONTEXT).catch(() => {});
				if (at === undefined && !last) return;
				await durable.commit(async (tx) => {
					const id = at === undefined ? null : await tx.createTask(GoalWake, { at }, { ownership: { kind: "conversation" }, conversationId: MAIN, background: true });
					(await tx.doc(SessionDoc, MAIN)).wake = id;
				}, BACKGROUND_CONTEXT);
			})
			.catch((error: unknown) => reportError("pi-goal-x: setting the goal's timer", error, BACKGROUND_CONTEXT));
	};

	let at: { env: ExecutionEnv; folder: string } | undefined;

	/** The folder the core works in: the session's own, or the copy of it when that is on another machine. */
	const place = async (context: Context) => {
		unready = NO_FOLDER;
		const open = harness();
		const location = (await open?.location(conversationKey(MAIN), context)) as { folder?: string } | undefined;
		if (!open || !location?.folder) return false;
		const env = await open.env(location as never, context);
		if (!env) {
			unready = "The session's machine can't be reached, so the goal waits.";
			return false;
		}
		at = { env, folder: location.folder };
		// The tests run everything a second time as if this computer were another machine.
		if (env.id !== THIS_COMPUTER || process.env.PI_GOAL_X_TEST_COPY) {
			// Each session has its own copy: one worker must not clear or send what another is writing.
			const dir = join(tmpdir(), "pi-goal-x-machines", createHash("sha256").update(`${env.id}\n${location.folder}\n${sessionId}`).digest("hex").slice(0, 16));
			if (machine?.dir !== dir) machine = await Machine.open(env, location.folder, dir, context);
			// Reaching another machine needs a context that carries the worker's host: the tests ask for one as SSH would.
			if (process.env.PI_GOAL_X_TEST_COPY) await chord(async () => {}, context);
			// What the core remembers of the goals is from before what was just brought over.
			if (await machine.pull(env, context)) invalidateGoalPoolCache();
			cwd = dir;
			return true;
		}
		machine = undefined;
		cwd = location.folder;
		return existsSync(cwd);
	};

	/** Saves what the core changed: the session, and on another machine the goal files. Says what was not saved. */
	const saved = async () => {
		await writing;
		// Also after a Stop, whose own context is already cancelled.
		const kept = await reaching(async (context) => machine?.push(context)).catch((error: unknown) => {
			reportError("pi-goal-x: writing the goal files to the session's machine", error, BACKGROUND_CONTEXT);
			return ["(the machine could not be reached)"];
		});
		return kept?.length ? `Goal files were not saved on the session's machine: ${kept.join(", ")}. It has its own version. Check get_goal and try again.` : undefined;
	};

	/**
	 * Where the conversation works, the first time its saved focus, and the goal's file as it is now. False, with the
	 * reason in `unready`, when the goal files can't be read.
	 */
	const ready = async (context: Context) => {
		const placed = await place(context).catch((error: unknown) => {
			unready = `The session's machine could not be read, so the goal waits: ${(error as Error).message}`;
			return false;
		});
		if (!placed) return false;
		await (loaded ??= (async () => {
			const saved = await harness()?.durable.snapshot(SessionDoc, MAIN, context);
			if (saved) entries.push(...(JSON.parse(JSON.stringify(saved.entries)) as Entry[]));
			// Loads your module, if one is set.
			outbound([], true);
			await core.focus.load(ctx() as never);
			rehydrateDraft(core as never, ctx() as never);
			core.scheduler.attach(ctx() as never);
			// Loading stops the goal's sleep, so a wait has to be set again.
			const waiting = core.state.goal?.scheduler;
			if (waiting?.phase === "waiting" && waiting.owner === sessionId) core.scheduler.schedule(ctx() as never);
		})());
		// A finished goal waits for the run's end to be archived, and the disk's active goals no longer list it.
		const goal = core.state.goal;
		if (goal?.status !== "complete" || goal.archivedPath) core.reconcileFocusedGoalFromDisk(ctx() as never);
		if (!inPi && held()) await release(context);
		return true;
	};

	const main = (api: { conversationId: ConversationId }) => api.conversationId === MAIN;
	const active = () => (core.state.goal?.status === "active" && core.state.goal.autoContinue ? core.state.goal : undefined);
	/** pi in the middle of a run in this chat, as of the last request. */
	let inPi: { goalId?: string | null } | undefined;
	/** A run another session, pi or Roam, is in the middle of, here or of the goal. Doing its work here would do it twice. */
	const held = () => {
		if (inPi) return true;
		const scheduler = active()?.scheduler;
		return !running && !!scheduler && scheduler.owner !== sessionId && (scheduler.phase === "claimed" || scheduler.phase === "running");
	};

	/** A pi that was killed in mid-run is not working on anything: its goal is paused, as pi does when it starts again. */
	const release = async (context: Context) => {
		const goal = active()!;
		const owner = goal.scheduler!.owner;
		if (!at || !/^[\w-]+$/.test(owner)) return;
		let said = "";
		const ran = await at.env.exec(`read pid host < .pi/goals/.locks/${owner}.pi && [ "$host" = "$(hostname)" ] && ! kill -0 "$pid" && rm -f .pi/goals/.locks/${owner}.pi && echo gone`, { cwd: at.folder, onOutput: (text) => void (said += text) }, context);
		if (!ran.ok || !said.includes("gone")) return;
		const reason = "Stopped mid-step. Nothing is repeated on its own: check what the last step did.";
		core.goalService.apply(ctx() as never, {
			expectedGoalId: goal.id,
			mutate: (now) => ({ ...now, status: "paused", autoContinue: false, stopReason: "agent", pauseReason: reason, scheduler: now.scheduler && { ...now.scheduler, generation: randomUUID(), phase: "idle", decision: undefined, dispatch: undefined, wait: undefined } }),
			ledger: (now) => [{ type: "goal_paused", goalId: now.id, reason, source: "agent", at: new Date().toISOString() }],
		});
		await saved();
		changed();
	};

	/** Whether a pi is auditing the goal: the audit stays with that process until it ends. */
	const inPiAudit = async (context: Context) => {
		const goal = core.state.goal;
		const owner = goal?.scheduler?.owner;
		if (!at || !goal || !owner || owner === sessionId || !/^[\w-]+$/.test(owner) || !/^[\w-]+$/.test(goal.id)) return false;
		let said = "";
		await at.env.exec(`read pid host < .pi/goals/.locks/${owner}.pi && [ "$host" = "$(hostname)" ] && kill -0 "$pid" && grep -F '"goalId":"${goal.id}"' .pi/goals/goal_events.jsonl | grep -F '"type":"audit_' | tail -n 1`, { cwd: at.folder, onOutput: (text) => void (said += text) }, context);
		return said.includes('"type":"audit_started"');
	};

	/** A run starts: the core's own dispatch, or something a person or another plugin said. */
	const begin = () => {
		running = true;
		core.scheduler.begin(ctx() as never);
		core.scheduler.message(ctx() as never, dispatch ? { role: "custom", customType: "pi-goal-event", details: dispatch } : { role: "user" });
		dispatch = undefined;
	};

	/** A run is over: the core decides what comes next, and a finished goal is archived. */
	const settle = (successful: boolean) => {
		running = false;
		const goal = core.state.goal;
		if (goal?.status === "complete" && !goal.archivedPath) archiveCompletedGoal(core as never, ctx() as never, goal);
		core.scheduler.settled(ctx() as never, successful && !!active());
	};

	/** A command from the page or the chat. It asks nothing back: the last answer goes ahead, or continues a kept draft. */
	const press = async (name: string, params: Record<string, unknown>) => {
		const notices: string[] = [];
		const select = async (_title: string, options: string[]) => (params.args === "" ? options[0] : options.at(-1));
		let stop = false;
		const call = { ...ctx(), hasUI: true, ui: { ...ui, notify: (text: string) => void notices.push(text), select, confirm: async () => true }, abort: () => void (stop = running) };
		// The time up to now is the goal's, also when this stops it.
		if (running) core.progress.charge(ctx() as never);
		const result = await runGoalAction(core as never, call as never, name, params);
		return { notices, stop, error: result.ok ? undefined : result.error.message };
	};

	/** `/goal-status` as a sentence, where there is no dashboard to draw. */
	const status = () => {
		const goal = core.state.goal;
		if (goal) return `The goal "${goal.objective.split("\n")[0]}" is ${goal.status}. The Goal view, under the message box, has the detail.`;
		const open = [...core.state.goalsById.values()].filter((other) => other.status !== "complete").length;
		return open ? `Open goals: ${open}, none chosen for this session. Press Focus on one in the Goal view, under the message box.` : "No goal is set.";
	};

	/** Runs a command the run started with, and says what to tell the model about it. */
	const typed = async (last: { role: string; content?: unknown; timestamp?: number } | undefined) => {
		if (last?.role !== "user") return undefined;
		const content = last.content;
		// Roam puts who sent it in a part of its own, before the person's words.
		const said = typeof content === "string" ? content : ((content as { text?: string }[] | undefined)?.find((part) => part.text && !part.text.startsWith("<sender "))?.text ?? "");
		const match = TYPED.exec(said.trim());
		if (!match) return undefined;
		const [, id, args = ""] = match;
		// A worker that restarts asks again for the same message.
		if (entries.some((entry) => entry.customType === TYPED_ENTRY && (entry.data as { at?: number }).at === last.timestamp)) return undefined;
		const kept: Typed = { at: last.timestamp };
		host.appendEntry(TYPED_ENTRY, kept);
		// pi shows these in the terminal, as a menu or a box. Here the Goal view does that.
		const view = id === "goal-settings" ? "Goal settings are in the Goal view, behind its Goal settings button." : id === "goal-focus" ? "Open goals are listed in the Goal view, each with a Focus button." : id === "goal-status" ? status() : undefined;
		captured = [];
		let ran: { notices: string[]; error: string | undefined };
		let words: string;
		try {
			ran = view ? { notices: [view], error: undefined } : await press("command", { id, args });
		} finally {
			// A command that fails must not go on taking the core's messages.
			words = captured.join("\n\n");
			captured = undefined;
		}
		const { notices, error } = ran;
		changed();
		if (words) {
			// The command drafts a goal: its instructions belong to the message the person typed.
			kept.words = words;
			save();
			return undefined;
		}
		return [view ? `The user typed /${id}.` : `pi-goal-x has just run /${id} for the user.`, ...notices, ...(error ? [error] : []), "Tell them the outcome in one short sentence. Call no tools and start no work."].join("\n");
	};

	/** The messages as the model gets them: a typed drafting command carries its instructions, the same every time. */
	const worded = <M extends { role: string; content?: unknown; timestamp?: number }>(messages: readonly M[]): M[] => {
		const words = new Map(entries.flatMap((entry) => (entry.customType === TYPED_ENTRY && (entry.data as Typed).words ? [[(entry.data as Typed).at, (entry.data as Typed).words!] as const] : [])));
		return messages.map((message) => {
			const more = message.role === "user" ? words.get(message.timestamp) : undefined;
			if (!more) return message;
			const content = typeof message.content === "string" ? [{ type: "text", text: message.content }] : (message.content as object[]);
			return { ...message, content: [...content, { type: "text", text: more }] };
		});
	};

	/** The run of another session the chat has already been told about. */
	let told: string | undefined;

	const hooks = [
		// The same calls pi refuses are refused here, and the work a call shows counts towards the goal's progress.
		hook(ToolTask, {
			beforeTool: async (call, api, context) => {
				if (!main(api as never) || !(await ready(context))) return undefined;
				const reason = gateToolCall(core as never, call.name, call.arguments, ctx() as never);
				return reason === undefined ? undefined : { block: reason };
			},
		}),
		hook(CompactionTask, {
			beforeCompact: async (_compaction, api, context) => {
				if (main(api as never) && (await ready(context)) && shouldArmPostCompactReminder(core.state.goal)) core.runtime.armPostCompactReminder();
				return undefined;
			},
		}),
		hook(GenerationTask, {
			beforeRequest: async (request, api, context) => {
				if (!main(api) || !(await ready(context))) return undefined;
				// Also while the agent works: a command typed then reaches the run as a message.
				const ran = await typed(request.messages.at(-1) as never);
				const linked = running ? null : await linkOf(context);
				inPi = linked ? await piRun(at!.env, at!.folder, linked.file, context) : undefined;
				if (held()) {
					const goalId = inPi?.goalId;
					if (goalId && !core.state.goalsById.has(goalId)) {
						invalidateGoalPoolCache();
						await core.focus.load(ctx() as never);
					}
					const goal = (goalId && core.state.goalsById.get(goalId)) || active();
					const name = goal?.objective.split("\n")[0]!.slice(0, 120);
					// Said in the chat once for each of that session's runs, so the person knows why the goal is not worked on here.
					const run = inPi ? "pi" : active()!.scheduler!.generation;
					if (told !== run) {
						told = run;
						await harness()!.durable.commit(async (tx) => void (await tx.appendEntry(MAIN, { kind: Note.kind, data: { title: (await inPiAudit(context)) ? "pi is auditing the goal: answering only" : inPi ? "pi is working in this chat: answering only" : "Another session is working on the goal: answering only" } })), context);
					}
					await saved();
					const note = inPi
						? `pi is in the middle of a run in this chat right now${name ? `, on the goal "${name}"` : ""}. Do not do the work asked for there or change its goal: only answer the new message.`
						: `Another session is working on the goal "${name}" right now. Do not do that goal's work or change the goal: only answer the message. /goal-resume here takes the goal over.`;
					return { messages: [...worded(request.messages as never) as typeof request.messages, { role: "user" as const, content: [ran, note].filter(Boolean).join("\n"), timestamp: 0 }] };
				}
				// The time the last step's tools took is the goal's too, as in pi.
				if (running) core.progress.charge(ctx() as never);
				if (running) core.scheduler.turn(ctx() as never);
				else begin();
				// As pi does at each turn: a stop belongs to the request it happened in.
				core.runtime.advanceTurn();
				core.state.goalWorkToolCalledThisTurn = false;
				core.progress.begin();
				const messages = worded(request.messages as never) as typeof request.messages;
				if (ran) {
					await saved();
					return { messages: [...messages, { role: "user" as const, content: ran, timestamp: 0 }] };
				}
				const unchanged = messages.every((message, at) => message === request.messages[at]);
				// pi's own goal block, with its notes: an auditor's rejection, a stalled goal, what compaction dropped.
				const parts = goalContextParts(core as never, ctx() as never);
				if (!parts || parts.onlyIfSent) return unchanged ? undefined : (await saved(), { messages });
				const text = [parts.state, parts.counters, parts.ephemeral].filter(Boolean).join("\n");
				await saved();
				return { messages: [...messages, { role: "user" as const, content: text, timestamp: 0 }] };
			},
			afterResponse: async (message, api, context) => {
				if (!main(api) || !(await ready(context)) || held()) return;
				core.progress.charge(ctx() as never, { completedTurnTokens: assistantTurnTokens(message) });
				await saved();
				// The tools run next: the page counts their time from here.
				changed();
			},
			onYield: async (_answer, api, context) => {
				if (!main(api) || !(await ready(context)) || held()) return undefined;
				yielding = true;
				settle(true);
				// The core sends the next run from a timer of no length.
				await new Promise((done) => setTimeout(done, 0));
				yielding = false;
				await saved();
				changed();
				if (!dispatch) return undefined;
				begin();
				return { kind: "continue" as const, continue: CONTINUE };
			},
			onRunEnd: async (end, api) => {
				if (!main(api)) return;
				// A stopped run's context is cancelled, and the goal still has to be paused.
				await reaching(async (context) => {
					if (!(await ready(context))) return;
					const stopped = end.kind === "unanswered" ? end.reason === "aborted" : end.cut === "aborted";
					// Stopping an answer here does not stop the run another session has.
					if (stopped && !held()) core.lifecycle.pause(ctx() as never);
					// A run that a tool ended, or that failed, gets here without yielding.
					if (running) {
						core.progress.charge(ctx() as never);
						settle(end.kind !== "unanswered");
					}
					await saved();
					changed();
					await mirror(context);
				});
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
			if (!(await ready(context))) return refuse(unready);
			calling = context;
			const dialogs = createDialogs(api, context);
			// What the core would have told the person is said under the step, where they can see it.
			const warnings: string[] = [];
			const call = ctx({ api, context, harness: harness()! }, dialogs);
			call.ui.notify = (text, type) => {
				if (type === "warning" || type === "error") warnings.push(text);
			};
			const result = await definition.execute(api.callId, args, context.abortSignal, undefined, call).catch((error: unknown) => {
				if (!dialogs.parked()) throw error;
				return undefined;
			});
			core.progress.charge(call as never);
			const unsaved = await saved();
			changed();
			const park = dialogs.parked();
			// Kept with the conversation: the page's worker is not always the one that asked.
			if (dialogs.used()) await api.commit(async (tx) => void ((await tx.doc(SessionDoc, MAIN)).card = dialogs.card() ?? null), context);
			if (!park && dialogs.failed()) throw dialogs.failed()!.error;
			if (park || !result) return park!;
			return {
				output: [...(result.content as { type: "text"; text: string }[]), ...[...warnings, ...(unsaved ? [unsaved] : [])].map((text) => ({ type: "text" as const, text }))],
				...(result.details === undefined ? {} : { details: JSON.parse(JSON.stringify(result.details)) as JsonValue }),
				...(result.isError ? { isError: true } : {}),
				...(result.terminate ? { control: { terminate: true } } : {}),
			};
		},
	});

	const extension: Extension = defineExtension({ name: goalPlugin.name, tools: [...tools.values()].map(durable), hooks, tasks: [GoalWake, DropCard] });

	/** The goal as the page shows it. */
	const snapshot = async (context: Context): Promise<JsonValue> => {
		const is = await ready(context);
		if (!is) return null;
		const draft = activeDraft(core);
		const drafting = draft && { mode: draft.mode, topic: draft.originalTopic };
		const shown = buildGoalRpcSnapshot(core as never, ctx() as never);
		const kept = !shown.goal && !draft ? (savedDraft(ctx() as never, "goal") ?? savedDraft(ctx() as never, "sisyphus")) : undefined;
		const unfinished = kept && { mode: kept.mode, topic: kept.originalTopic };
		const piAuditing = await inPiAudit(context);
		// Time still being counted: the page goes on counting it, also while a command runs.
		const ticking = running && !!active();
		if (ticking && shown.goal) shown.goal.usage.activeSeconds += core.accounting.liveSeconds();
		return JSON.parse(JSON.stringify({ ...shown, countedAt: ticking ? Date.now() : undefined, drafting, unfinished, piAuditing, form: settingsFields(cwd) })) as JsonValue;
	};

	/** A control pressed on the page. */
	/** The whole chat, oldest first. */
	const transcript = async (context: Context) => {
		const conversation = (await harness()!.durable.conversation(MAIN, context))!;
		const records: Awaited<ReturnType<Here["records"]>> = [];
		let cursor: Parameters<typeof conversation.entries>[2];
		do {
			const page = await conversation.entries({ order: "ascending" }, 200, cursor, context);
			records.push(...(page.items as unknown as typeof records));
			cursor = page.next;
		} while (cursor !== undefined);
		return records;
	};

	let link: Link | null | undefined;
	let syncing: Promise<unknown> = Promise.resolve();
	const linkOf = async (context: Context) => (link ??= (((await harness()!.durable.snapshot(SessionDoc, MAIN, context))?.chat as Link | null | undefined) ?? null));
	const keep = async (next: Link, context: Context) => {
		link = next;
		await harness()!.durable.commit(async (tx) => void ((await tx.doc(SessionDoc, MAIN)).chat = JSON.parse(JSON.stringify(next))), context);
	};
	const here = (context: Context): Here => ({
		session: sessionId,
		records: () => transcript(context),
		add: (entries) =>
			harness()!.durable.commit(async (tx) => {
				const ids: (number | string)[] = [];
				for (const { head, ...entry } of entries) {
					const kept = typeof head === "object" ? ids[head.at] : head;
					ids.push((await tx.appendEntry(MAIN, { ...entry, ...(kept !== undefined && { head: kept }) } as never)).id as never);
				}
				return ids;
			}, context),
		focus: { focusedGoalId: core.state.goal?.id ?? null, ...(core.state.externalFocusRoot && !machine ? { storageRoot: core.state.focusStorageRoot } : {}) },
	});

	/** Keeps the chat and its pi file in step, one at a time. A run under way is left to finish first. */
	const mirror = (context: Context) => {
		const next = syncing.then(async () => {
			if (!at || running || !(await hasPi(at.env, at.folder, context))) return;
			const known = await linkOf(context);
			// A chat is worth keeping once the agent has answered in it.
			if (!known && !(await transcript(context)).some((record) => record.model?.some((message) => message.role === "assistant"))) return;
			const done = await sync(at.env, at.folder, known, here(context), context);
			await keep(done.link, context);
			// pi moved the chat to another goal: so does Roam. One made in pi since this session started is read first.
			if (done.goalId && done.goalId !== core.state.goal?.id) {
				if (!core.state.goalsById.has(done.goalId)) {
					invalidateGoalPoolCache();
					await core.focus.load(ctx() as never);
				}
				if (core.state.goalsById.has(done.goalId)) await press("focus", { goalId: done.goalId });
				await saved();
				await keep({ ...done.link, goalId: core.state.goal?.id ?? null }, context);
			}
		});
		syncing = next.catch((error: unknown) => reportError("pi-goal-x: keeping the chat in step with pi", error, BACKGROUND_CONTEXT));
		return syncing;
	};

	/** `chat.sync` brings this chat up to date and finds pi's new ones; `chat.link` takes one of those up. */
	const chat = async (name: string, params: Record<string, unknown>, context: Context): Promise<ActionAnswer> => {
		const notices: string[] = [];
		const { env, folder } = at!;
		if (name === "chat.link") {
			const records = await transcript(context);
			if (!(await linkOf(context))) await keep(await linkPi(env, folder, String(params.file), sessionId, records.length, context), context);
		}
		await mirror(context);
		changed();
		if (name !== "chat.sync" || !(await hasPi(env, folder, context))) return { notices };
		// What a session made for one of them starts with: the folder and model of this one.
		const location = await harness()!.location(conversationKey(MAIN), context);
		const { model, thinkingLevel } = await (await harness()!.durable.conversation(MAIN, context))!.agent(context);
		const start = { location: location && { kind: "folder", location }, model: model && { provider: model.provider, model: model.modelId, thinking: thinkingLevel } };
		return { notices, chats: await newPiChats(env, folder, async (id) => core.state.goalsById.get(id)?.objective.split("\n")[0] ?? (await goalTitle(env, folder, id, context)), context), start };
	};

	const act = async (name: string, params: Record<string, unknown>, context: Context): Promise<ActionAnswer> => {
		const notices: string[] = [];
		// Sent when the session is looked at: pi may have changed a goal file since it was last read.
		if (name === "chat.sync") invalidateGoalPoolCache();
		if (!(await ready(context))) return { error: unready, notices };
		if (name.startsWith("chat.")) return chat(name, params, context).catch((error: unknown) => ({ error: (error as Error).message, notices }));
		if (name === "command" && !PAGE_COMMANDS.has(String(params.id))) return { error: "That command is not available on this page.", notices };
		if (name === "trust") {
			trustVerifyCommand(cwd, undefined, (text) => void notices.push(text));
			await saved();
			changed();
			return { notices };
		}
		const drafted = activeDraft(core);
		// The page asked the person already.
		const result = await press(name, params);
		if (drafted && !activeDraft(core)) {
			// A cancelled draft's question is nobody's any more.
			const durable = harness()!.durable;
			const card = (await durable.snapshot(SessionDoc, MAIN, context))?.card as string | null | undefined;
			if (card) await durable.commit(async (tx) => void (await tx.createTask(DropCard, { request: card }, { ownership: { kind: "conversation" }, conversationId: MAIN, background: true })), context);
		}
		notices.push(...result.notices);
		const unsaved = await saved();
		// pi's pause, clear and unfocus also stop the turn under way, a running command included.
		if (result.stop) {
			await (await harness()!.durable.conversation(MAIN, context))?.abort(context);
			host.appendEntry(CUT_ENTRY, true);
			// Seen where it happened: Roam's own line for a stopped command says only that it ran.
			await harness()!.durable.commit(async (tx) => void (await tx.appendEntry(MAIN, { kind: Note.kind, data: { title: "Stopped here: you paused or cleared the goal" } })), context);
		}
		if (unsaved) notices.push(unsaved);
		changed();
		return result.error ? { error: result.error, notices } : { notices };
	};

	return {
		extension,
		snapshot,
		act,
		watch(tell: () => void) {
			watchers.add(tell);
			return () => void watchers.delete(tell);
		},
		reaching,
		attach(open: () => OpenHarness | undefined, session: string, host: typeof workerHost) {
			workerHost = host;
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
					.then(async () => {
						await attached(BACKGROUND_CONTEXT);
						shown.set(await session.reaching((context) => session.snapshot(context)));
					})
					.catch((error: unknown) => {
						// Also reached once the page is gone: stop telling it.
						stop();
						if ((error as { code?: string }).code !== "released") reportError("pi-goal-x: showing the goal", error, BACKGROUND_CONTEXT);
					});
			};
			const view = object.derive([shown], ([value]) => value);
			const opened = object.registry(SessionHarness);
			/** The page can ask before the session's harness is open. */
			const attached = async (context: Context) => void (await (await until(opened, (value) => value !== undefined, context))!.ready(context));
			const stop = session.watch(read);
			read();
			return {
				snapshot: () => view,
				action: async ({ name, params }, context) => {
					await attached(context);
					return session.reaching((own) => session.act(name, (params ?? {}) as Record<string, unknown>, own), context);
				},
			};
		},
		{ admit: admitBySessionAccess(GoalRemote) },
	);
	contribute(facetHost, goalPlugin.id("harness"), (part) => {
		const open = part.registry(SessionHarness);
		const runtime = part.registry(WorkerRuntime).value;
		session.attach(() => open.value, runtime.session, runtime.host);
	});
});
