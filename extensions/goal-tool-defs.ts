/**
 * The goal tools as Pi registers them: the shared specs (goal-tool-specs.ts) plus
 * how the call and result look. Loads at startup without the code behind the
 * tools. The tool files add `execute` to these.
 */

import type { TSchema } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { renderGoalResult as RenderGoalResultFunction } from "./goal-render.ts";
import { truncateText } from "./goal-names.ts";
import { QUESTIONNAIRE_TOOL_NAME } from "./goal-names.ts";
import { GET_GOAL_TOOL_SPEC, CREATE_GOAL_TOOL_SPEC, UPDATE_GOAL_TOOL_SPEC, SET_GOAL_TASKS_TOOL_SPEC, UPDATE_GOAL_TASK_TOOL_SPEC, QUESTIONNAIRE_TOOL_SPEC, PROPOSE_DRAFT_TOOL_SPEC } from "./goal-tool-specs.ts";

export { dropBlankStatus, dropKey, taskTreeSchema } from "./goal-tool-specs.ts";

type RenderGoalResult = typeof RenderGoalResultFunction;
type Definition<P extends TSchema> = Omit<ToolDefinition<P>, "execute">;
/** A tool result as plain text. Once the engine is loaded, its renderer shows the goal summary too. */
const renderGoalResult: RenderGoalResult = (result, options, theme) =>
	lateRender.result?.(result, options, theme) ?? new Text(result.content.find(item => item.type === "text")?.text ?? "", 0, 0);

const define = <P extends TSchema>(definition: Definition<P>): Definition<P> => definition;

/** Parts of the display that need the loaded engine. Set when it loads. Whatever they show was written by the engine, so it is loaded by then. */
export const lateRender: {
	result?: RenderGoalResult;
	goalEvent?: (message: never, options: never, theme: never) => unknown;
	goalAuditEvent?: (message: never, options: never, theme: never) => unknown;
	proposalCall?: (args: { objective?: unknown; tasks?: unknown; auto_continue?: boolean; block_completion?: boolean } | undefined, theme: { fg(color: string, text: string): string; bold(text: string): string }) => Text } = {};

export const GET_GOAL_TOOL = define({
		...GET_GOAL_TOOL_SPEC,
		renderCall(_args, theme) {
			return new Text(theme.fg("toolTitle", "get_goal"), 0, 0);
		},
		renderResult(result, _options, theme) {
			return renderGoalResult(result, _options, theme);
		},
});

export const CREATE_GOAL_TOOL = define({
		...CREATE_GOAL_TOOL_SPEC,
		renderCall(args, theme) {
			const prefix = args?.mode === "sisyphus" ? "create_goal sisyphus " : "create_goal ";
			return new Text(theme.fg("toolTitle", prefix) + theme.fg("muted", args?.objective ?? ""), 0, 0);
		},
		renderResult(result, _options, theme) {
			return renderGoalResult(result, _options, theme);
		},
});

export const UPDATE_GOAL_TOOL = define({
		...UPDATE_GOAL_TOOL_SPEC,
		renderCall(args, theme) {
			return new Text(theme.fg("toolTitle", "update_goal ") + theme.fg("muted", args?.status ?? ""), 0, 0);
		},
		renderResult(result, _options, theme) {
			return renderGoalResult(result, _options, theme);
		},
});

export const SET_GOAL_TASKS_TOOL = define({
		...SET_GOAL_TASKS_TOOL_SPEC,
		renderCall(args, theme) {
			const summary = args?.change_summary ? truncateText(args.change_summary, 80) : `${args?.tasks?.length ?? 0} tasks`;
			return new Text(theme.fg("toolTitle", "set_goal_tasks ") + theme.fg("muted", summary), 0, 0);
		},
		renderResult(result, _options, theme) {
			return renderGoalResult(result, _options, theme);
		},
});

export const UPDATE_GOAL_TASK_TOOL = define({
		...UPDATE_GOAL_TASK_TOOL_SPEC,
		renderCall(args, theme) {
			const summary = args?.updates?.length ? `${args.updates.length} updates` : `${args?.task_id ?? ""} ${args?.status ?? ""}`;
			return new Text(theme.fg("toolTitle", "update_goal_task ") + theme.fg("muted", summary), 0, 0);
		},
		renderResult(result, _options, theme) {
			return renderGoalResult(result, _options, theme);
		},
});

export const QUESTIONNAIRE_TOOL = define({
		...QUESTIONNAIRE_TOOL_SPEC,
		renderCall() { return new Text(QUESTIONNAIRE_TOOL_NAME, 0, 0); },
		renderResult(result, _opts, theme) { return renderGoalResult(result, _opts, theme); },
});

export const PROPOSE_DRAFT_TOOL = define({
		...PROPOSE_DRAFT_TOOL_SPEC,
		renderCall(args, theme) {
			return lateRender.proposalCall?.(args, theme) ?? new Text(theme.fg("toolTitle", "propose_goal_draft ") + theme.fg("muted", String(args?.objective ?? "")), 0, 0);
		},
		renderResult(result, _opts, theme) { return renderGoalResult(result, _opts, theme); },
});
