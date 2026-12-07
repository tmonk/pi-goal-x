/**
 * Names and small checks that are needed at startup: the session entry types,
 * the host events, the goal tools and their profile, the host RPC transport,
 * the active goal file name and the delegated-session check. Light on purpose:
 * it loads before anything else of ours, and one file costs less to load than
 * several.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { GoalCore } from "./goal-state.ts";

/** The custom entry and message types this extension writes to the session. */
export const STATE_ENTRY = "pi-goal-state";
export const FOCUS_ENTRY = "pi-goal-focus";
export const GOAL_EVENT_ENTRY = "pi-goal-event";
export const GOAL_AUDIT_ENTRY = "pi-goal-audit-event";

/** The host events the extension listens to. The shell registers each at startup; the engine checks it has a handler for each. */
export const GOAL_EVENT_NAMES = [
	"before_provider_request",
	"context_with_system",
	"agent_start",
	"message_start",
	"turn_start",
	"tool_call",
	"tool_execution_end",
	"turn_end",
	"message_end",
	"session_start",
	"session_before_compact",
	"session_compact",
	"session_compact_failed",
	"session_tree",
	"before_agent_start",
	"agent_end",
	"agent_settled",
	"session_shutdown",
] as const;

export type GoalEventName = typeof GOAL_EVENT_NAMES[number];

/** Other extensions report background work with this event. */
export const GOAL_BUSY_EVENT = "pi-goal:busy";

/** pi-subagents marks fresh, forked, resumed and nested worker processes. */
export function isDelegatedGoalSession(env: Record<string, string | undefined> = process.env): boolean {
	const depth = Number(env.PI_SUBAGENT_DEPTH);
	return env.PI_SUBAGENT_CHILD === "1" || (Number.isFinite(depth) && depth > 0);
}

export const ACTIVE_NAME = /^active_goal_.*\.md$/;

/** True for the base name of an active goal file. */
export function isActiveGoalFileName(name: string): boolean {
	return ACTIVE_NAME.test(name);
}

export function truncateText(value: string, max = 120): string {
	const oneLine = value.replace(/\s+/g, " ").trim();
	return oneLine.length > max ? `${oneLine.slice(0, max - 3)}...` : oneLine;
}

// ── tools ──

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

// ── host RPC ──

/**
 * Host RPC transport. Hosts that embed Pi as a process cannot mount the
 * terminal dashboard (Pi's RPC mode drops widget factories), so they ask over
 * Pi's event bus instead. This file is all that loads at startup; the snapshot
 * and action code in `goal-rpc.ts` loads on the first request.
 */
export const GOAL_RPC_REQUEST = "pi-goal:rpc:v1:request";
export const GOAL_RPC_REPLY_PREFIX = "pi-goal:rpc:v1:reply:";

export interface GoalRpcRequest {
	v: 1;
	/** Chosen by the host. The reply goes to `GOAL_RPC_REPLY_PREFIX + requestId`. */
	requestId: string;
	/** The session the host is showing. Only that session's goal is ever served. */
	sessionId: string;
	method: "snapshot" | "settings" | "action";
	params?: Record<string, unknown>;
}

/** Listens for requests. The implementation loads on the first one, and so does the core if it is not there yet. */
export function listenForGoalRpc(events: ExtensionAPI["events"] | undefined, getCore: () => Promise<GoalCore>): (() => void) | null {
	return events?.on(GOAL_RPC_REQUEST, (raw) => {
		void Promise.all([import("./goal-rpc.ts"), getCore()]).then(([module, core]) => module.handleGoalRpcRequest(core, raw), () => {});
	}) ?? null;
}

export function registerGoalRpc(core: GoalCore): (() => void) | null {
	return listenForGoalRpc(core.pi.events, () => Promise.resolve(core));
}
