import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import type { GoalCore } from "./goal-state.ts";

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
