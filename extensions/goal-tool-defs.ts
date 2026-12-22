/**
 * The goal tools as pi registers them: the shared specs plus how each call and result look. Plain data, so it loads at
 * startup without the code behind the tools.
 */

import type { TSchema } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { renderGoalResult as RenderGoalResultFunction } from "./goal-render.ts";
import { QUESTIONNAIRE_TOOL_NAME, truncateText } from "./goal-startup.ts";
import {
	GET_GOAL_SPEC,
	CREATE_GOAL_SPEC,
	UPDATE_GOAL_SPEC,
	SET_GOAL_TASKS_SPEC,
	UPDATE_GOAL_TASK_SPEC,
	QUESTIONNAIRE_SPEC,
	PROPOSE_DRAFT_SPEC,
} from "./goal-tool-specs.ts";

type RenderGoalResult = typeof RenderGoalResultFunction;
type Definition<P extends TSchema> = Omit<ToolDefinition<P>, "execute">;
/** A tool result as plain text. Once the engine is loaded, its renderer shows the goal summary too. */
const renderGoalResult: RenderGoalResult = (result, options, theme) =>
	lateRender.result?.(result, options, theme) ?? new Text(result.content.find(item => item.type === "text")?.text ?? "", 0, 0);

/** Parts of the display that need the loaded engine. Set when it loads. Whatever they show was written by the engine, so it is loaded by then. */
export const lateRender: {
	result?: RenderGoalResult;
	goalEvent?: (message: never, options: never, theme: never) => unknown;
	goalAuditEvent?: (message: never, options: never, theme: never) => unknown;
	proposalCall?: (args: { objective?: unknown; tasks?: unknown; auto_continue?: boolean; block_completion?: boolean } | undefined, theme: { fg(color: string, text: string): string; bold(text: string): string }) => Text } = {};

export const GET_GOAL_TOOL: Definition<typeof GET_GOAL_SPEC.parameters> = {
	...GET_GOAL_SPEC,
	renderCall(_args, theme) {
		return new Text(theme.fg("toolTitle", "get_goal"), 0, 0);
	},
	renderResult(result, _options, theme) {
		return renderGoalResult(result, _options, theme);
	},
};

export const CREATE_GOAL_TOOL: Definition<typeof CREATE_GOAL_SPEC.parameters> = {
	...CREATE_GOAL_SPEC,
	renderCall(args, theme) {
		const prefix = args?.mode === "sisyphus" ? "create_goal sisyphus " : "create_goal ";
		return new Text(theme.fg("toolTitle", prefix) + theme.fg("muted", args?.objective ?? ""), 0, 0);
	},
	renderResult(result, _options, theme) {
		return renderGoalResult(result, _options, theme);
	},
};

export const UPDATE_GOAL_TOOL: Definition<typeof UPDATE_GOAL_SPEC.parameters> = {
	...UPDATE_GOAL_SPEC,
	renderCall(args, theme) {
		return new Text(theme.fg("toolTitle", "update_goal ") + theme.fg("muted", args?.status ?? ""), 0, 0);
	},
	renderResult(result, _options, theme) {
		return renderGoalResult(result, _options, theme);
	},
};

export const SET_GOAL_TASKS_TOOL: Definition<typeof SET_GOAL_TASKS_SPEC.parameters> = {
	...SET_GOAL_TASKS_SPEC,
	renderCall(args, theme) {
		const summary = args?.change_summary ? truncateText(args.change_summary, 80) : `${args?.tasks?.length ?? 0} tasks`;
		return new Text(theme.fg("toolTitle", "set_goal_tasks ") + theme.fg("muted", summary), 0, 0);
	},
	renderResult(result, _options, theme) {
		return renderGoalResult(result, _options, theme);
	},
};

export const UPDATE_GOAL_TASK_TOOL: Definition<typeof UPDATE_GOAL_TASK_SPEC.parameters> = {
	...UPDATE_GOAL_TASK_SPEC,
	renderCall(args, theme) {
		const summary = args?.updates?.length ? `${args.updates.length} updates` : `${args?.task_id ?? ""} ${args?.status ?? ""}`;
		return new Text(theme.fg("toolTitle", "update_goal_task ") + theme.fg("muted", summary), 0, 0);
	},
	renderResult(result, _options, theme) {
		return renderGoalResult(result, _options, theme);
	},
};

export const QUESTIONNAIRE_TOOL: Definition<typeof QUESTIONNAIRE_SPEC.parameters> = {
	...QUESTIONNAIRE_SPEC,
	renderCall() { return new Text(QUESTIONNAIRE_TOOL_NAME, 0, 0); },
	renderResult(result, _opts, theme) { return renderGoalResult(result, _opts, theme); },
};

export const PROPOSE_DRAFT_TOOL: Definition<typeof PROPOSE_DRAFT_SPEC.parameters> = {
	...PROPOSE_DRAFT_SPEC,
	renderCall(args, theme) {
		return lateRender.proposalCall?.(args, theme) ?? new Text(theme.fg("toolTitle", "propose_goal_draft ") + theme.fg("muted", String(args?.objective ?? "")), 0, 0);
	},
	renderResult(result, _opts, theme) { return renderGoalResult(result, _opts, theme); },
};
