import type { GoalCore } from "./goal-state.ts";
import { GOAL_RPC_REPLY_PREFIX, GOAL_RPC_REQUEST, type GoalRpcRequest } from "./goal-rpc-contract.ts";

interface GoalRpcSurface {
	handle(raw: unknown): void;
	stop(): void;
}

/**
 * Subscribe the RPC surface without loading its implementation at startup.
 * Hosts that never call `pi-goal:rpc:v1` pay only this module; the first
 * request loads `goal-rpc.ts` once and is then replayed into it. A load failure
 * is answered instead of being swallowed, because the host is waiting.
 */
export function registerGoalRpc(core: GoalCore): { stop(): void } {
	const events = core.pi.events;
	if (!events) return { stop() {} };
	let stopped = false;
	let surface: Promise<GoalRpcSurface> | null = null;
	const fail = (raw: unknown) => {
		const request = raw as Partial<GoalRpcRequest> | undefined;
		if (stopped || !request || typeof request.requestId !== "string") return;
		try {
			events.emit(`${GOAL_RPC_REPLY_PREFIX}${request.requestId}`, {
				v: 1, requestId: request.requestId, ok: false,
				error: { code: "failed", message: "The goal RPC surface could not be loaded." },
			});
		} catch { /* The host bus is best-effort. */ }
	};
	const unsubscribe = events.on(GOAL_RPC_REQUEST, (raw) => {
		if (stopped) return;
		surface ??= import("./goal-rpc.ts").then((module) => module.createGoalRpcSurface(core));
		surface.then((value) => value.handle(raw), () => fail(raw));
	});
	return {
		stop() {
			stopped = true;
			try { unsubscribe?.(); } catch { /* Already detached. */ }
			void surface?.then((value) => value.stop(), () => {});
		},
	};
}
