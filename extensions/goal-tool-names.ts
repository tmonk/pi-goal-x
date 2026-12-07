import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

export const CREATE_GOAL_TOOL_NAME = "create_goal";
export const GET_GOAL_TOOL_NAME = "get_goal";
export const UPDATE_GOAL_TOOL_NAME = "update_goal";
export const SET_GOAL_TASKS_TOOL_NAME = "set_goal_tasks";
export const UPDATE_GOAL_TASK_TOOL_NAME = "update_goal_task";
export const QUESTIONNAIRE_TOOL_NAME = "goal_questionnaire";
export const PROPOSE_DRAFT_TOOL_NAME = "propose_goal_draft";

/** The stable core model surface: three tools, installed without phase-dependent sync. */
export const CORE_GOAL_TOOL_NAMES = [CREATE_GOAL_TOOL_NAME, GET_GOAL_TOOL_NAME, UPDATE_GOAL_TOOL_NAME] as const;

/** The two consolidated task tools advertised when tasks are enabled. */
export const TASK_TOOL_NAMES = [SET_GOAL_TASKS_TOOL_NAME, UPDATE_GOAL_TASK_TOOL_NAME] as const;

/** Fixed task-enabled profile: all five registered goal tools. */
export const FIVE_GOAL_TOOLS = [...CORE_GOAL_TOOL_NAMES, ...TASK_TOOL_NAMES] as const;

/** Drafting tools. Always advertised; they refuse calls when no draft is active. */
export const DRAFTING_GOAL_TOOLS = [
	QUESTIONNAIRE_TOOL_NAME,
	PROPOSE_DRAFT_TOOL_NAME,
] as const;

/** Every goal tool this extension registers (used by installGoalToolProfile). */
export const ALL_REGISTERED_GOAL_TOOLS = [...FIVE_GOAL_TOOLS, ...DRAFTING_GOAL_TOOLS] as const;

/**
 * Legacy work-tool classification plus the common host work tools. Scheduling
 * does not require membership: idle pacing uses the narrower progress set.
 */
export const GOAL_WORK_TOOL_NAMES = [
	UPDATE_GOAL_TOOL_NAME,
	SET_GOAL_TASKS_TOOL_NAME,
	UPDATE_GOAL_TASK_TOOL_NAME,
	CREATE_GOAL_TOOL_NAME,
	GET_GOAL_TOOL_NAME,
	"write",
	"edit",
	"bash",
	"read",
	"grep",
	"find",
	"ls",
] as const;

/**
 * The subset of GOAL_WORK_TOOL_NAMES that indicates actual progress (excludes
 * read-only surface tools such as get_goal and create_goal).
 */
export const GOAL_PROGRESS_TOOL_NAMES = [
	UPDATE_GOAL_TOOL_NAME,
	UPDATE_GOAL_TASK_TOOL_NAME,
	"write",
	"edit",
	"bash",
	"read",
	"grep",
	"find",
	"ls",
] as const;

/** Tools the model may still call on a stopped turn (state reads only). */
export const POST_STOP_ALLOWED_TOOLS = ["get_goal"] as const;

/**
 * The goal tools to advertise. The tool list is the start of the cached prompt,
 * so it depends only on the disableTasks setting, never on goal or draft state.
 * Each tool rejects calls that are wrong for the current state.
 */
export function applicableGoalTools(tasksEnabled: boolean): string[] {
	return [...(tasksEnabled ? FIVE_GOAL_TOOLS : CORE_GOAL_TOOL_NAMES), ...DRAFTING_GOAL_TOOLS];
}

/**
 * Advertises the goal tools. Only the disableTasks setting changes the list;
 * goal status, focus and drafting never do, so the cached prompt prefix
 * survives them. Host tools are left alone, and nothing is set when the list is
 * already right. False when the host refused.
 */
export function installToolProfile(pi: Pick<ExtensionAPI, "getActiveTools" | "setActiveTools">, tasksEnabled: boolean): boolean {
	try {
		const current = new Set(pi.getActiveTools());
		for (const knownGoalTool of ALL_REGISTERED_GOAL_TOOLS) current.delete(knownGoalTool);
		for (const goalTool of applicableGoalTools(tasksEnabled)) current.add(goalTool);
		const next = [...current].sort();
		const before = [...pi.getActiveTools()].sort();
		if (next.length !== before.length || next.some((name, index) => name !== before[index])) {
			pi.setActiveTools([...current]);
		}
		return true;
	} catch (err) {
		console.error("[pi-goal] installGoalToolProfile error:", err instanceof Error ? err.message : String(err));
		return false;
	}
}
