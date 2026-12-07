/**
 * Names and small checks that are needed at startup: the session entry types,
 * the host events, the active goal file name and the delegated-session check.
 * Light on purpose; it loads before anything else of ours.
 */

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
