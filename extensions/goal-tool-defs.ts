/**
 * What the model sees of each goal tool: name, description, schema and how the
 * call and result look. Plain data, so it loads at startup without the code
 * behind the tools. The tool files add `execute` to these.
 */

import { Type, type TSchema } from "typebox";
import type { ToolDefinition } from "@earendil-works/pi-coding-agent";
import { Text } from "@earendil-works/pi-tui";
import type { renderGoalResult as RenderGoalResultFunction } from "./goal-render.ts";
import {
	QUESTIONNAIRE_TOOL_NAME,
	PROPOSE_DRAFT_TOOL_NAME,
	SET_GOAL_TASKS_TOOL_NAME,
	UPDATE_GOAL_TASK_TOOL_NAME,
	truncateText,
} from "./goal-startup.ts";

/** A string enum as `{ type: "string", enum }`, which providers that reject `anyOf`/`const` accept. Same schema Pi's own `StringEnum` makes. */
function StringEnum<T extends readonly string[]>(values: T, options?: { description?: string }) {
	return Type.Unsafe<T[number]>({ type: "string", enum: values, ...(options?.description ? { description: options.description } : {}) });
}

const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === "object" && !Array.isArray(value);

/** Remove a blank top-level status so an otherwise valid batch call passes validation. */
export function dropBlankStatus(args: unknown): unknown {
	if (!isObject(args)) return args;
	const { status, ...rest } = args;
	return typeof status === "string" && !status.trim() ? rest : args;
}

/** Remove one top-level argument, if present. */
export function dropKey(args: unknown, key: string): unknown {
	if (!isObject(args) || !(key in args)) return args;
	const { [key]: _dropped, ...rest } = args;
	return rest;
}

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

/** The flat task list taken by set_goal_tasks and propose_goal_draft. */
export function taskTreeSchema() {
	return Type.Array(Type.Object({
		id: Type.String({ description: "Short slug, e.g. task-1." }),
		title: Type.String(),
		parent_id: Type.Optional(Type.String({ description: "Leave out for top-level tasks." })),
		verification_contract: Type.Optional(Type.String({ description: "Evidence needed to complete it." })),
		lightweight_subtasks: Type.Optional(Type.Boolean({ description: "Its subtasks do not block it." })),
	}));
}

export const GET_GOAL_TOOL = define({
		name: "get_goal",
		label: "Get Goal",
		description: "Read focused goal state. Default: compact summary. Retrieve full objective/contracts, tasks, or history in 4000-character pages with section and cursor. verbose preserves full legacy output.",
		promptSnippet: "Inspect goal state or retrieve omitted requirements.",
		promptGuidelines: [],
		parameters: Type.Object({
			section: Type.Optional(StringEnum(["summary", "objective", "tasks", "history"] as const)),
			task_id: Type.Optional(Type.String({description: "With section=tasks, retrieve one task."})),
			cursor: Type.Optional(Type.String({maxLength: 256, description: "Next page; repeat section/task."})),
			verbose: Type.Optional(Type.Boolean({ description: "Full detail mode." })),
			include_history: Type.Optional(Type.Boolean()),
		}, { additionalProperties: false }),
		renderCall(_args, theme) {
			return new Text(theme.fg("toolTitle", "get_goal"), 0, 0);
		},
		renderResult(result, _options, theme) {
			return renderGoalResult(result, _options, theme);
		},
});

export const CREATE_GOAL_TOOL = define({
		name: "create_goal",
		label: "Create Goal",
		description: "Create and focus a persistent goal only on explicit user request; other open goals remain unchanged.",
		promptSnippet: "Create a goal only when explicitly requested.",
		promptGuidelines: ["Never infer persistent goals, Sisyphus mode, or token budgets from an ordinary task. The objective must faithfully preserve all user requirements and ordered steps."],
		parameters: Type.Object({
			objective: Type.String({ description: "Full objective; preserve ordered steps and done criteria." }),
			mode: Type.Optional(StringEnum(["regular", "sisyphus"] as const, { description: "Default regular; sisyphus only if requested." })),
			token_budget: Type.Optional(Type.Integer({ minimum: 1, description: "Whole-token budget, only if supplied by the user." })),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		renderCall(args, theme) {
			const prefix = args?.mode === "sisyphus" ? "create_goal sisyphus " : "create_goal ";
			return new Text(theme.fg("toolTitle", prefix) + theme.fg("muted", args?.objective ?? ""), 0, 0);
		},
		renderResult(result, _options, theme) {
			return renderGoalResult(result, _options, theme);
		},
});

export const UPDATE_GOAL_TOOL = define({
		name: "update_goal",
		label: "Update Goal",
		description: "Update lifecycle status or optionally save continuation. New waits require strictExecutionContract opt-in. Wait: future ISO deadline; reuse wait_id/deadline without polling on recheck. Completion is audited.",
		promptSnippet: "Complete, block, pause, or optionally save a scheduling decision.",
		promptGuidelines: [],
		parameters: Type.Object({
			status: Type.Optional(StringEnum(["complete", "blocked", "paused"] as const, { description: "Exclusive with continuation." })),
			continuation: Type.Optional(Type.Union([
				Type.Object({ kind: Type.Literal("ready") }, { additionalProperties: false }),
				Type.Object({ kind: Type.Literal("wait"), reason: Type.String({ minLength: 1, maxLength: 2000 }), deadline: Type.String(), wait_id: Type.Optional(Type.String()), polling: Type.Optional(Type.Object({ interval_seconds: Type.Integer({ minimum: 1 }), max_checks: Type.Integer({ minimum: 1 }) }, { additionalProperties: false })) }, { additionalProperties: false }),
			])),
			reason: Type.Optional(Type.String({ description: "Required when status is paused or blocked: describe the concrete blocker." })),
			attempted_actions: Type.Optional(Type.Array(Type.String({ maxLength: 240 }), { maxItems: 8, description: "Actions attempted against the blocker." })),
			suggested_action: Type.Optional(Type.String({ description: "Optional suggested next step when status is paused." })),
			completion_summary: Type.Optional(Type.String({ description: "Untrusted completion claim; never evidence." })),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		renderCall(args, theme) {
			return new Text(theme.fg("toolTitle", "update_goal ") + theme.fg("muted", args?.status ?? ""), 0, 0);
		},
		renderResult(result, _options, theme) {
			return renderGoalResult(result, _options, theme);
		},
});

export const SET_GOAL_TASKS_TOOL = define({
		name: SET_GOAL_TASKS_TOOL_NAME,
		label: "Set Goal Tasks",
		description: "Set or restructure the task tree with user confirmation. Matching IDs retain progress; removed IDs are deleted. Confirmation stops the turn; continuation follows.",
		promptSnippet: "Set the goal task tree with confirmation.",
		promptGuidelines: ["Use tasks only for useful milestones. Restructure an existing tree only when the user asks or requirements structurally change. Input is a flat parent-linked tree, at most 50 tasks, within configured depth. lightweight_subtasks is valid only on parents."],
		parameters: Type.Object({
			tasks: taskTreeSchema(),
			block_completion: Type.Optional(Type.Boolean({ description: "The goal cannot complete until every task is done." })),
			change_summary: Type.Optional(Type.String()),
		}, { additionalProperties: false }),
		executionMode: "sequential",
		renderCall(args, theme) {
			const summary = args?.change_summary ? truncateText(args.change_summary, 80) : `${args?.tasks?.length ?? 0} tasks`;
			return new Text(theme.fg("toolTitle", "set_goal_tasks ") + theme.fg("muted", summary), 0, 0);
		},
		renderResult(result, _options, theme) {
			return renderGoalResult(result, _options, theme);
		},
});

export const UPDATE_GOAL_TASK_TOOL = define({
		name: UPDATE_GOAL_TASK_TOOL_NAME,
		label: "Update Goal Task",
		description: "Update task progress without stopping the turn. Use ordered updates for an atomic batch, or task_id/status for one task. An invalid update rejects the whole batch.",
		promptSnippet: "Start, complete, skip, or reopen tasks; batch related progress.",
		promptGuidelines: ["start requires pending and sets current task. complete requires evidence for contracted tasks and completed/skipped non-lightweight children. skipped requires a reason and explicit user direction or a hard contradiction; never skip to avoid work. pending reopens skipped tasks only; completed tasks are immutable. Completing/skipping the current task clears focus."],
		parameters: Type.Object({
			task_id: Type.Optional(Type.String({ description: "Single-task form; with updates, any non-empty root fields must repeat one batch entry." })),
			status: Type.Optional(StringEnum(["start", "complete", "skipped", "pending"] as const, { description: "Single-task status. Leave it out when using updates." })),
			updates: Type.Optional(Type.Array(Type.Object({task_id: Type.String(), status: StringEnum(["start", "complete", "skipped", "pending"] as const), evidence: Type.Optional(Type.String()), reason: Type.Optional(Type.String())}, {additionalProperties: false}), {maxItems: 100, description: "Ordered atomic batch. An empty array is allowed only with valid single-task fields."})),
			evidence: Type.Optional(Type.String({ description: "Completion evidence; max 200 chars." })),
			reason: Type.Optional(Type.String({ description: "Required for skipped." })),
		}, { additionalProperties: false }),
		// Some models send "" for every optional field. Google rejects "" in an
		// enum, so it is not in the schema; drop a blank status here instead,
		// before Pi validates the call.
		prepareArguments: (args) => dropBlankStatus(args) as never,
		executionMode: "sequential",
		renderCall(args, theme) {
			const summary = args?.updates?.length ? `${args.updates.length} updates` : `${args?.task_id ?? ""} ${args?.status ?? ""}`;
			return new Text(theme.fg("toolTitle", "update_goal_task ") + theme.fg("muted", summary), 0, 0);
		},
		renderResult(result, _options, theme) {
			return renderGoalResult(result, _options, theme);
		},
});

export const QUESTIONNAIRE_TOOL = define({
		name: QUESTIONNAIRE_TOOL_NAME,
		label: "Ask Drafting Questions",
		description: "During a goal draft, ask the user one or more questions in a dialog.",
		parameters: Type.Object({
			questions: Type.Array(Type.Object({
				question: Type.String(),
				options: Type.Optional(Type.Array(Type.String())),
				recommended: Type.Optional(Type.Integer({ minimum: 0, description: "Index of the suggested option." })),
				allow_custom: Type.Optional(Type.Boolean({ description: "Default true." })),
				context: Type.Optional(Type.String()),
			}), { minItems: 1 }),
		}, { additionalProperties: false }),
		renderCall() { return new Text(QUESTIONNAIRE_TOOL_NAME, 0, 0); },
		renderResult(result, _opts, theme) { return renderGoalResult(result, _opts, theme); },
});

export const PROPOSE_DRAFT_TOOL = define({
		name: PROPOSE_DRAFT_TOOL_NAME,
		label: "Propose Goal Draft",
		description: "Show the drafted goal, and tasks if any, for the user to confirm.",
		parameters: Type.Object({
			objective: Type.String({ description: "The whole goal block, headings included." }),
			tasks: Type.Optional(taskTreeSchema()),
			block_completion: Type.Optional(Type.Boolean({ description: "The goal cannot complete until every task is done." })),
			token_budget: Type.Optional(Type.Union([Type.Integer({ minimum: 1 }), Type.Null()], { description: "Only if the user asked for a budget. null removes it." })),
			auto_continue: Type.Optional(Type.Boolean({ description: "Default true." })),
		}, { additionalProperties: false }),
		// Older prompts asked for a sisyphus flag. The draft already knows its mode.
		prepareArguments: (args) => dropKey(args, "sisyphus") as never,
		executionMode: "sequential",
		renderCall(args, theme) {
			return lateRender.proposalCall?.(args, theme) ?? new Text(theme.fg("toolTitle", "propose_goal_draft ") + theme.fg("muted", String(args?.objective ?? "")), 0, 0);
		},
		renderResult(result, _opts, theme) { return renderGoalResult(result, _opts, theme); },
});
