import * as fs from "node:fs";
import * as path from "node:path";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { runGoalCompletionAuditor } from "./goal-auditor.ts";
import { commandProblems, registerCommandRoots, type GoalCommandId } from "./goal-command-table.ts";
import {
	GOAL_AUDIT_ENTRY, GOAL_BUSY_EVENT, GOAL_EVENT_ENTRY, GOAL_EVENT_NAMES, installToolProfile, isActiveGoalFileName, isDelegatedGoalSession, listenForGoalRpc, type GoalEventName,
	inTurn,
} from "./goal-startup.ts";
import {
	CREATE_GOAL_TOOL, GET_GOAL_TOOL, PROPOSE_DRAFT_TOOL, QUESTIONNAIRE_TOOL, SET_GOAL_TASKS_TOOL, UPDATE_GOAL_TASK_TOOL, UPDATE_GOAL_TOOL, lateRender,
} from "./goal-tool-defs.ts";
import { configureLocale } from "./i18n/index.ts";
import { startupSettings, type StartupSettings } from "./goal-startup.ts";
import type { GoalEngine } from "./goal-engine.ts";

type Dependencies = { runCompletionAuditor?: typeof runGoalCompletionAuditor };
type EngineModule = typeof import("./goal-engine.ts");
type Handler = (event: unknown, ctx: ExtensionContext) => unknown;
type Recorded = { name: GoalEventName; event: unknown; ctx: ExtensionContext };

/** The events of one agent run, which the engine needs to have seen if a goal appears during it. */
const RUN_EVENTS = new Set<GoalEventName>(["before_agent_start", "agent_start", "message_start", "turn_start", "tool_call", "tool_execution_end", "turn_end", "message_end", "agent_end"]);

/**
 * Does this session have anything for the engine to do? A goal file, an entry
 * of ours in the session, or a goals folder set somewhere else.
 */
function hasGoalWork(ctx: ExtensionContext, startup: StartupSettings): boolean {
	if (startup.customGoalsRoot) return true;
	try {
		if (ctx.sessionManager.getBranch().some(entry => String((entry as { customType?: unknown }).customType ?? "").startsWith("pi-goal"))) return true;
		return fs.readdirSync(path.resolve(ctx.cwd, ".pi/goals")).some(isActiveGoalFileName);
	} catch (error) {
		return (error as NodeJS.ErrnoException).code !== "ENOENT";
	}
}

/**
 * pi-goal thin installer. It registers the tools, commands and event handlers
 * from plain data, and the engine (goal-engine.ts, all the code that works on a
 * goal) loads when there is something to do: a goal exists, or a command or
 * tool runs. A session with no goal never loads it.
 *
 * `eager` is for tests: the engine is built now, and every event goes to it.
 */
export default function goalExtension(
	pi: ExtensionAPI,
	dependencies: Dependencies = {},
	eager?: EngineModule,
): void | Promise<void> {
	if (isDelegatedGoalSession()) {
		// Inherit conversation without inheriting ownership of the parent's goal.
		return inTurn(() => import("./goal-session-safety.ts")).then(({ filterGoalSessionContext }) =>
			inTurn(() => import("./goal-context.ts")).then(({ registerGoalContext }) => registerGoalContext(pi, messages => filterGoalSessionContext(messages, true))));
	}
	// Command descriptions are translated once, here, so pick the language first.
	// The session start picks it again from the session folder.
	let startup = startupSettings(process.cwd());
	const startupCommands = startup.commands;
	configureLocale(startup.locale);

	let engine: GoalEngine | undefined;
	let loading: Promise<GoalEngine> | undefined;
	let lastStart: Recorded | undefined;
	let run: Recorded[] = [];
	let busyReports: unknown[] = [];
	let eagerReady: Promise<void> | undefined;
	let stopListening: Array<() => void> = [];

	const build = (module: EngineModule): GoalEngine => {
		const built = module.createGoalEngine(pi, dependencies, startupCommands);
		// Test/debug hook: expose the core for harness introspection (no behavior).
		(pi as unknown as { _goalCore?: unknown })._goalCore = built.core;
		return built;
	};
	/** Loads the engine and brings it up to date with the session. */
	const loadEngine = (): Promise<GoalEngine> => loading ??= (async () => {
		const built = build(await inTurn(() => import("./goal-engine.ts")));
		for (const stop of stopListening.splice(0)) stop();
		const call = async ({ name, event, ctx }: Recorded) => { await (built.handlers.get(name) as Handler)(event, ctx); };
		if (lastStart) await call(lastStart);
		for (const report of busyReports.splice(0)) built.core.scheduler.reportBusy(report);
		for (const recorded of run.splice(0)) await call(recorded).catch(() => {});
		engine = built;
		return built;
	})();
	if (eager) {
		engine = build(eager);
		loading = Promise.resolve(engine);
		eagerReady = engine.preload();
	}

	// The engine's own renderers, once it is loaded. Anything to show was written by it.
	pi.registerMessageRenderer(GOAL_EVENT_ENTRY, (message, options, theme) => lateRender.goalEvent?.(message as never, options as never, theme as never) as never);
	pi.registerMessageRenderer(GOAL_AUDIT_ENTRY, (message, options, theme) => lateRender.goalAuditEvent?.(message as never, options as never, theme as never) as never);

	const problems = commandProblems(startupCommands);
	registerCommandRoots(pi, problems.length ? undefined : startupCommands, async (id: GoalCommandId, args, ctx) => {
		await (await loadEngine()).core.invokeGoalCommand!(id, args, ctx);
	});

	for (const definition of [GET_GOAL_TOOL, CREATE_GOAL_TOOL, UPDATE_GOAL_TOOL, SET_GOAL_TASKS_TOOL, UPDATE_GOAL_TASK_TOOL, QUESTIONNAIRE_TOOL, PROPOSE_DRAFT_TOOL]) {
		pi.registerTool({
			...definition,
			// Straight into the tool when it is loaded: a call waits for nothing.
			execute(...args: never[]) {
				const tool = engine ? engine.tool(definition.name) : loadEngine().then(ready => ready.tool(definition.name));
				const run = (found: { execute(...a: never[]): unknown }) => found.execute(...args);
				return tool instanceof Promise ? tool.then(run) : run(tool);
			},
		} as never);
	}

	/**
	 * The command shortcuts work before there is a goal. The code that knows the keys loads in the background; a press of
	 * one loads the engine and hands the key to it.
	 */
	const watchCommandKeys = (ctx: ExtensionContext): (() => void) | undefined => {
		if (!ctx.hasUI) return undefined;
		let keys: typeof import("./goal-key-match.ts") | undefined;
		void inTurn(() => import("./goal-key-match.ts")).then(module => { keys = module; }, () => {});
		return ctx.ui.onTerminalInput(data => {
			if (!keys?.isCommandKey(data, ctx.cwd)) return undefined;
			void loadEngine().then(ready => ready.keyHandler(ctx)(data)).catch(error => ctx.ui.notify(String(error), "error"));
			return { consume: true };
		});
	};

	/** An event while the engine is not loaded: nothing to do unless a goal is about. */
	const whileLight = (name: GoalEventName, event: unknown, ctx: ExtensionContext): unknown => {
		if (name === "session_start" || name === "session_tree") {
			for (const stop of stopListening.splice(0)) stop();
			run = [];
			busyReports = [];
			startup = startupSettings(ctx.cwd);
			lastStart = { name, event, ctx };
			if (hasGoalWork(ctx, startup)) return loadEngine().then(() => undefined);
			configureLocale(startup.locale);
			installToolProfile(pi, !startup.disableTasks);
			stopListening = [
				watchCommandKeys(ctx),
				listenForGoalRpc(pi.events, async raw => {
					const [rpc, { core }] = await Promise.all([inTurn(() => import("./goal-rpc.ts")), loadEngine()]);
					await rpc.handleGoalRpcRequest(core, raw);
				}),
				pi.events?.on(GOAL_BUSY_EVENT, report => { busyReports.push(report); }),
			].filter((stop): stop is () => void => !!stop);
		} else if (name === "session_shutdown") {
			for (const stop of stopListening.splice(0)) stop();
			run = [];
			lastStart = undefined;
		} else if (name === "agent_settled") {
			run = [];
		} else if (RUN_EVENTS.has(name)) {
			run.push({ name, event, ctx });
		}
		// A goal is created by a command or a tool, which load the engine. Until then there is nothing for the other events to change.
		return undefined;
	};
	// A chat Pi Roam has too: read in first, before goals are looked for in it.
	for (const name of ["session_start", "input", "agent_start", "agent_settled", "session_shutdown"] as const) {
		(pi.on as (name: string, handler: Handler) => void)(name, async (_event, ctx) => void (await inTurn(() => import("./goal-roam-chat.ts"))).onRoamChat(name, ctx));
	}
	for (const name of GOAL_EVENT_NAMES) {
		(pi.on as (name: string, handler: Handler) => void)(name, (event, ctx) => {
			if (engine) return (engine.handlers.get(name) as Handler)(event, ctx);
			if (loading) return loading.then(ready => (ready.handlers.get(name) as Handler)(event, ctx));
			return whileLight(name, event, ctx);
		});
	}
	return eagerReady;
}
