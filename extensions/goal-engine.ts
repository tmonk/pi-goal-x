import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { runGoalCompletionAuditor } from "./goal-auditor.ts";
import { registerGoalCommands } from "./goal-commands.ts";
import { registerGoalEvents } from "./goal-events.ts";
import { GOAL_EVENT_NAMES, type GoalEventName } from "./goal-names.ts";
import { renderGoalAuditEvent, renderGoalEvent, renderGoalResult } from "./goal-format.ts";
import { createGoalCore, type GoalCore } from "./goal-state.ts";
import { registerCoreTools } from "./goal-core-tools.ts";
import { registerTaskTools } from "./goal-task-tools.ts";
import { registerDraftingTools } from "./goal-drafting-tools.ts";
import { runGoalCompletionFlow } from "./goal-completion.ts";
import { lateRender } from "./goal-tool-defs.ts";
import type { GoalCommands } from "./goal-command-table.ts";

type Handler = (event: never, ctx: ExtensionContext) => unknown;
type Tool = { execute(...args: never[]): unknown };

/**
 * Everything that works on a goal. All state lives in the GoalCore
 * (goal-state.ts). The engine registers its handlers and tools on a stand-in
 * for the host, so the shell (goal.ts) can register the same names at startup
 * and call these when the work is needed.
 */
export interface GoalEngine {
	core: GoalCore;
	handlers: ReadonlyMap<GoalEventName, Handler>;
	tools: ReadonlyMap<string, Tool>;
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

	const core = createGoalCore(standIn, dependencies);
	registerGoalCommands(core, commands);
	registerCoreTools(core, { runGoalCompletionFlow });
	registerTaskTools(core);
	registerDraftingTools(core);
	registerGoalEvents(core);
	for (const name of GOAL_EVENT_NAMES) if (!handlers.has(name)) throw new Error(`No handler for ${name}.`);
	lateRender.result = renderGoalResult;
	lateRender.goalEvent = renderGoalEvent;
	lateRender.goalAuditEvent = renderGoalAuditEvent;
	return { core, handlers, tools };
}
