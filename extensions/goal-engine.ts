import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { runGoalCompletionAuditor } from "./goal-auditor.ts";
import { commandProblems, type GoalCommands } from "./goal-command-table.ts";
import { registerGoalEvents } from "./goal-events.ts";
import { GOAL_EVENT_NAMES, type GoalEventName, inTurn } from "./goal-startup.ts";
import { renderGoalAuditEvent, renderGoalEvent, renderGoalResult } from "./goal-render.ts";
import { createGoalCore, type GoalCore } from "./goal-state.ts";
import { lateRender } from "./goal-tool-defs.ts";
import { goalTerminalInput } from "./goal-terminal-input.ts";

type Handler = (event: never, ctx: ExtensionContext) => unknown;
type GoalCommandRunner = NonNullable<GoalCore["invokeGoalCommand"]>;
type Tool = { execute(...args: never[]): unknown };

/**
 * Everything that works on a goal. All state lives in the GoalCore
 * (goal-state.ts). The engine registers its handlers and tools on a stand-in
 * for the host, so the shell (goal.ts) can register the same names at startup
 * and call these when the work is needed. The command handlers and most tools
 * load on first use, so a session that only talks to a goal does not load them.
 */
export interface GoalEngine {
	core: GoalCore;
	handlers: ReadonlyMap<GoalEventName, Handler>;
	/** The tool's code, at once when it is loaded. */
	tool(name: string): Tool | Promise<Tool>;
	/** The keyboard hook, for a key that arrived before the engine was loaded. */
	keyHandler(ctx: ExtensionContext): (data: string) => unknown;
	/** Loads the command handlers and every tool. */
	preload(): Promise<void>;
}

export function createGoalEngine(
	pi: ExtensionAPI,
	dependencies: { runCompletionAuditor?: typeof runGoalCompletionAuditor },
	commands: GoalCommands | undefined,
): GoalEngine {
	const handlers = new Map<GoalEventName, Handler>();
	const tools = new Map<string, Tool>();
	const standIn: ExtensionAPI = Object.create(pi);
	standIn.on = ((name: GoalEventName, handler: Handler) => {
		if (handlers.has(name)) throw new Error(`Two handlers for ${name}.`);
		handlers.set(name, handler);
	}) as unknown as ExtensionAPI["on"];
	standIn.registerTool = ((tool: { name: string; execute: Tool["execute"] }) => { tools.set(tool.name, tool); }) as unknown as ExtensionAPI["registerTool"];

	// pi's child sessions. Each loads the first time it is asked for.
	const core = createGoalCore(standIn, {
		runCompletionAuditor: dependencies.runCompletionAuditor ?? (async args => (await inTurn(() => import("./goal-auditor.ts"))).runGoalCompletionAuditor(args)),
		runBlockerOracle: async args => (await inTurn(() => import("./goal-oracle-run.ts"))).runBlockerOracle(args),
	});
	const problems = commandProblems(commands);
	core.loadedCommands = problems.length ? undefined : commands;
	core.controlWarnings = problems;
	let runCommand: GoalCommandRunner | undefined;
	let commandsReady: Promise<void> | undefined;
	const loadCommands = () => commandsReady ??= inTurn(() => import("./goal-commands.ts")).then(({ goalCommandInvoker }) => { runCommand = goalCommandInvoker(core); });
	core.invokeGoalCommand = (id, args, ctx) => runCommand ? runCommand(id, args, ctx) : loadCommands().then(() => runCommand!(id, args, ctx));

	// A draft loads the tools before its first request (see loadTools), so the proposal shows its call in full.
	let toolsReady: Promise<void> | undefined;
	const loadTools = () => toolsReady ??= Promise.all([inTurn(() => import("./goal-core-tools.ts")), inTurn(() => import("./goal-task-tools.ts")), inTurn(() => import("./goal-completion.ts")), inTurn(() => import("./goal-drafting-tools.ts")), inTurn(() => import("./goal-proposal-render.ts"))])
		.then(([{ registerCoreTools }, { registerTaskTools }, { runGoalCompletionFlow }, { registerDraftingTools }, { renderProposalCall }]) => {
			lateRender.proposalCall = (args, theme) => renderProposalCall(core, args, theme);
			registerCoreTools(core, { runGoalCompletionFlow });
			registerTaskTools(core);
			registerDraftingTools(core);
		});
	core.loadTools = loadTools;

	registerGoalEvents(core);
	for (const name of GOAL_EVENT_NAMES) if (!handlers.has(name)) throw new Error(`No handler for ${name}.`);
	lateRender.result = renderGoalResult;
	lateRender.goalEvent = renderGoalEvent;
	lateRender.goalAuditEvent = renderGoalAuditEvent;
	return {
		core,
		handlers,
		keyHandler: ctx => goalTerminalInput(core, ctx),
		tool: name => tools.get(name) ?? loadTools().then(() => tools.get(name)!),
		preload: async () => { await Promise.all([loadCommands(), loadTools()]); },
	};
}
