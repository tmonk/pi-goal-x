/**
 * Transport names for the host RPC. Kept in their own module so the startup
 * import graph stays small: goal.ts subscribes through the lazy bootstrap and
 * the full snapshot implementation is only loaded by hosts that call it.
 */
export const GOAL_RPC_VERSION = 1;
export const GOAL_RPC_REQUEST = "pi-goal:rpc:v1:request";
export const GOAL_RPC_REPLY_PREFIX = "pi-goal:rpc:v1:reply:";

export interface GoalRpcRequest {
	v: 1;
	requestId: string;
	/** The host session that will consume the reply; must match this process's session. */
	sessionId: string;
	method: "snapshot" | "action";
	params?: Record<string, unknown>;
}

export interface GoalRpcErrorBody {
	code: string;
	message: string;
}

export interface GoalRpcReplyBody<T = unknown> {
	v: 1;
	requestId: string;
	ok: boolean;
	data?: T;
	error?: GoalRpcErrorBody;
}
