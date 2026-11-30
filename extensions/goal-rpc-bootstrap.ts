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
	method: "snapshot" | "action";
	params?: Record<string, unknown>;
}

export interface GoalRpcSurface {
	handle(raw: unknown): void;
	stop(): void;
}

/** Subscribes to requests and loads the implementation when the first one arrives. */
export function registerGoalRpc(core: GoalCore): { stop(): void } {
	const events = core.pi.events;
	if (!events) return { stop() {} };
	let stopped = false;
	let surface: Promise<GoalRpcSurface> | null = null;
	const unsubscribe = events.on(GOAL_RPC_REQUEST, (raw) => {
		if (stopped) return;
		surface ??= import("./goal-rpc.ts").then((module) => module.createGoalRpcSurface(core));
		surface.then((loaded) => loaded.handle(raw), () => {
			// The host is waiting for an answer, so a failed load must not stay silent.
			const requestId = (raw as Partial<GoalRpcRequest> | undefined)?.requestId;
			if (typeof requestId !== "string") return;
			try {
				events.emit(`${GOAL_RPC_REPLY_PREFIX}${requestId}`, { v: 1, requestId, ok: false, error: { code: "failed", message: "The goal RPC could not be loaded." } });
			} catch { /* The bus is best effort. */ }
		});
	});
	return {
		stop() {
			stopped = true;
			try { unsubscribe?.(); } catch { /* Already detached. */ }
			void surface?.then((loaded) => loaded.stop(), () => {});
		},
	};
}
