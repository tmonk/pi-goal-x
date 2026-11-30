import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { goalActivityEvents, type GoalLedgerEvent } from "./goal-ledger.ts";
import { loadSettingsSnapshot } from "./settings/resolve.ts";
import { completeGoalTask, reopenGoalTask } from "./goal-task-actions.ts";
import type { GoalCore } from "./goal-state.ts";
import type { GoalRecord } from "./goal-record.ts";
import { goalStorageContext } from "./storage/goal-root.ts";
import { GOAL_RPC_REPLY_PREFIX, type GoalRpcRequest } from "./goal-rpc-contract.ts";
import { deriveGoalDashboardModel, type GoalDashboardModel } from "./widgets/goal-dashboard-model.ts";

/**
 * Host-agnostic, versioned RPC surface for the goal dashboard.
 *
 * The TUI renders `deriveGoalDashboardModel` through a component factory that
 * only a real terminal can mount. Hosts that embed Pi as a process (pi-workspace,
 * pi-web, editor integrations, custom apps) cannot call
 * `ctx.ui.setWidget(key, factory)`, so they had no way to show goal progress or
 * usage at all. This module publishes the SAME derived model — plus task and
 * control actions — over Pi's public `events` bus, so any Pi-kernel host can
 * render goal progress, usage, the task tree, and the auditor state without
 * parsing terminal text or importing this package's internals.
 *
 * Contract (version 1):
 *   request  → pi.events.emit("pi-goal:rpc:v1:request", request)
 *   reply    → pi.events.emit(`pi-goal:rpc:v1:reply:${request.requestId}`, reply)
 *
 * The request carries `sessionId`; a host that is not the session that owns
 * the focus is rejected rather than served another conversation's goal. Reads
 * are always safe. Actions mutate goal state and MUST be confirmed by the
 * human in the host UI before the request is sent: there is no interactive
 * confirmation in this transport by design.
 */

export { GOAL_RPC_REPLY_PREFIX, GOAL_RPC_REQUEST, GOAL_RPC_VERSION } from "./goal-rpc-contract.ts";

/** Methods a host may call. Anything else is rejected with `unknown_method`. */
export type GoalRpcMethod = "snapshot" | "action";

/** Mutating actions, each mirroring a TUI command or dashboard toggle. */
export const GOAL_RPC_ACTIONS = [
	"pause",
	"resume",
	"auditor.on",
	"auditor.off",
	"auditor.inherit",
	"audit.abort",
	"task.complete",
	"task.reopen",
	"focus",
	"refresh",
] as const;
export type GoalRpcAction = (typeof GOAL_RPC_ACTIONS)[number];

export interface GoalRpcError {
	code: "invalid_request" | "session_mismatch" | "unavailable" | "unknown_method" | "unknown_action"
		| "not_focused" | "not_found" | "held" | "not_active" | "no_tasks" | "already_complete"
		| "not_complete" | "evidence_required" | "subtasks_incomplete" | "skip_requires_update" | "failed";
	message: string;
}

export interface GoalRpcReply<T = unknown> {
	v: 1;
	requestId: string;
	ok: boolean;
	data?: T;
	error?: GoalRpcError;
}

export interface GoalRpcTaskNode {
	id: string;
	title: string;
	status: "pending" | "complete" | "skipped";
	depth: number;
	isCurrent: boolean;
	verificationContract?: string;
	evidence?: string;
	completedAt?: string;
	totalSubtasks: number;
	completedSubtasks: number;
}

export interface GoalRpcSummary {
	id: string;
	title: string;
	/** Full objective, truncated only at the transport's documented limit. */
	objective: string;
	status: GoalDashboardModel["status"];
	usage: GoalDashboardModel["usage"];
	budget?: GoalDashboardModel["budget"];
	taskProgress?: GoalDashboardModel["taskProgress"];
	currentTask?: GoalDashboardModel["currentTask"];
	taskTree: GoalRpcTaskNode[];
	goalVerificationContract?: string;
	filePath?: string;
	scheduling: string[];
	idlePacing?: string;
}

export interface GoalRpcSnapshot {
	v: 1;
	sessionId: string;
	at: string;
	focused: boolean;
	otherOpenGoals: number;
	tasksEnabled: boolean;
	expanded: boolean;
	goal: GoalRpcSummary | null;
	openGoals: Array<{ id: string; title: string; status: GoalRecord["status"]; tokens: number; budget?: number }>;
	auditor: {
		enabled: boolean;
		mode: "on" | "off" | "inherit";
		reason: string;
		settingsEnabled: boolean;
		provider?: string;
		model?: string;
		thinkingLevel?: string;
	};
	auditorProgress?: {
		phase: string;
		label?: string;
		currentTool?: string;
		percentage?: number;
		elapsedMs: number;
	};
	auditResult?: { verdict: "approved" | "disapproved" | "error"; report: string; at: string };
	recentActivity: Array<{ at: string; kind: string; text: string; marker?: string }>;
	settings: {
		maxAutonomousRuns?: number;
		idleContinuationBackoff: boolean;
		stallTimeoutMinutes?: number;
	};
}

const OBJECTIVE_MAX = 12000;
const REPORT_MAX = 12000;
const ACTIVITY_MAX = 8;
const ACTIVITY_TEXT_MAX = 240;

function truncate(value: string | undefined, max: number): string | undefined {
	if (typeof value !== "string") return undefined;
	return value.length > max ? `${value.slice(0, max - 1)}…` : value;
}

function isObject(value: unknown): value is Record<string, unknown> {
	return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** The latest audit result in the bounded activity view, when the live card is gone. */
function latestAuditResult(events: GoalLedgerEvent[], goalId: string) {
	for (let index = events.length - 1; index >= 0; index -= 1) {
		const event = events[index]!;
		if (event.type === "audit_result" && event.goalId === goalId) {
			return { verdict: event.verdict, report: event.report, at: event.at };
		}
	}
	return undefined;
}

/**
 * Derive the host snapshot from live in-memory state. Exported for tests and
 * for hosts that embed the extension directly instead of using the event bus.
 */
export function buildGoalRpcSnapshot(core: GoalCore, ctx: ExtensionContext): GoalRpcSnapshot {
	const sessionId = ctx.sessionManager.getSessionId() ?? "";
	const settings = loadSettingsSnapshot(ctx.cwd);
	const display = core.view.goalForDisplay();
	const goal = display && core.state.focusedGoalId === display.id ? display : null;
	const openGoals = core.state.openGoals();
	const otherOpenGoals = openGoals.filter((item) => item.id !== goal?.id).length;
	const storage = goalStorageContext(ctx);
	const events = goal ? goalActivityEvents(storage, goal.id) : [];
	const model = goal && deriveGoalDashboardModel(goal, {
		commands: core.loadedCommands,
		maxAutonomousRuns: settings.value.maxAutonomousRuns,
		idleContinuationBackoff: settings.value.idleContinuationBackoff === true,
		focused: true,
		otherOpenGoals,
		ledgerEvents: events,
		activityLimit: ACTIVITY_MAX,
		tasksDisabled: core.state.tasksEnabled === false,
	});
	const auditorMode = goal?.skipAuditor === true ? "off" : "inherit";
	const settingsEnabled = settings.value.disabled !== true;
	const auditorEnabled = goal !== null && auditorMode !== "off" && settingsEnabled;
	const auditorReason = goal === null
		? "no focused goal"
		: auditorMode === "off"
			? "per-goal auditor is off"
			: !settingsEnabled
				? "auditor disabled in settings"
				: "enabled";
	const auditResult = goal
		? core.view.auditResult
			? { verdict: core.view.auditResult.verdict, report: core.view.auditResult.report, at: core.view.auditResult.at }
			: latestAuditResult(events, goal.id)
		: undefined;
	const progress = core.view.auditProgress;
	const taskTree: GoalRpcTaskNode[] = (model?.taskTree ?? []).map((node) => ({
		id: node.id,
		title: node.title,
		status: node.status,
		depth: node.depth,
		isCurrent: node.isCurrent,
		...(node.verificationContract ? { verificationContract: truncate(node.verificationContract, 2000) } : {}),
		...(node.evidence ? { evidence: truncate(node.evidence, 1000) } : {}),
		...(node.completedAt ? { completedAt: node.completedAt } : {}),
		totalSubtasks: node.totalSubtasks,
		completedSubtasks: node.completedSubtasks,
	}));
	return {
		v: 1,
		sessionId,
		at: new Date().toISOString(),
		focused: goal !== null,
		otherOpenGoals,
		tasksEnabled: core.state.tasksEnabled !== false,
		expanded: core.view.isDashboardExpanded(),
		goal: goal && model ? {
			id: goal.id,
			title: model.title,
			objective: truncate(goal.objective ?? "", OBJECTIVE_MAX) ?? "",
			status: model.status,
			usage: model.usage,
			...(model.budget ? { budget: model.budget } : {}),
			...(model.taskProgress ? { taskProgress: model.taskProgress } : {}),
			...(model.currentTask ? { currentTask: model.currentTask } : {}),
			taskTree,
			...(model.goalVerificationContract ? { goalVerificationContract: truncate(model.goalVerificationContract, 2000) } : {}),
			...(model.filePath ? { filePath: model.filePath } : {}),
			scheduling: model.scheduling,
			...(model.idlePacing ? { idlePacing: model.idlePacing } : {}),
		} : null,
		openGoals: openGoals.map((item) => ({
			id: item.id,
			title: item.objective.trim().split("\n")[0]?.slice(0, 200) ?? "",
			status: item.status,
			tokens: item.usage.tokensUsed,
			...(item.tokenBudget !== undefined ? { budget: item.tokenBudget } : {}),
		})),
		auditor: {
			enabled: auditorEnabled,
			mode: auditorMode,
			reason: auditorReason,
			settingsEnabled,
			...(settings.value.provider ? { provider: settings.value.provider } : {}),
			...(settings.value.model ? { model: settings.value.model } : {}),
			...(settings.value.thinkingLevel ? { thinkingLevel: settings.value.thinkingLevel } : {}),
		},
		...(progress ? {
			auditorProgress: {
				phase: progress.phase,
				...(progress.label ? { label: truncate(progress.label, 200) } : {}),
				...(progress.currentTool ? { currentTool: truncate(progress.currentTool, 200) } : {}),
				...(typeof progress.percentage === "number" ? { percentage: Math.max(0, Math.min(100, Math.round(progress.percentage))) } : {}),
				elapsedMs: Math.max(0, Math.round(progress.elapsedMs)),
			},
		} : {}),
		...(auditResult ? { auditResult: { ...auditResult, report: truncate(auditResult.report, REPORT_MAX) ?? "" } } : {}),
		recentActivity: (model?.recentActivity ?? []).slice(-ACTIVITY_MAX).map((item) => ({
			at: item.at,
			kind: item.kind,
			text: truncate(item.text, ACTIVITY_TEXT_MAX) ?? "",
			...(item.marker ? { marker: item.marker } : {}),
		})),
		settings: {
			...(settings.value.maxAutonomousRuns !== undefined ? { maxAutonomousRuns: settings.value.maxAutonomousRuns } : {}),
			idleContinuationBackoff: settings.value.idleContinuationBackoff === true,
			...(settings.value.stallTimeoutMinutes !== undefined ? { stallTimeoutMinutes: settings.value.stallTimeoutMinutes } : {}),
		},
	};
}

function actionError(code: GoalRpcError["code"], message: string): GoalRpcError {
	return { code, message };
}

/**
 * Dispatch one whitelisted action through the same service/command paths the
 * TUI uses. Never opens a dialog: any action that would need one (drafting,
 * tweaking, clearing) is deliberately absent from the whitelist.
 */
export async function performGoalRpcAction(
	core: GoalCore,
	ctx: ExtensionContext,
	name: unknown,
	params: Record<string, unknown>,
): Promise<{ ok: true } | { ok: false; error: GoalRpcError }> {
	if (typeof name !== "string" || !(GOAL_RPC_ACTIONS as readonly string[]).includes(name)) {
		return { ok: false, error: actionError("unknown_action", `Unsupported goal action: ${String(name)}`) };
	}
	const action = name as GoalRpcAction;
	const focusedGoalId = core.state.focusedGoalId;
	const command = async (id: "goal-pause" | "goal-resume" | "goal-refresh", args = "") => {
		if (!core.invokeGoalCommand) return { ok: false as const, error: actionError("unavailable" as const, "Goal commands are not loaded in this session.") };
		try {
			await core.invokeGoalCommand(id, args, ctx);
			core.updateUI(ctx);
			return { ok: true as const };
		} catch (error) {
			return { ok: false as const, error: actionError("failed" as const, String((error as Error)?.message ?? error).slice(0, 2000)) };
		}
	};
	switch (action) {
		case "pause":
			return await command("goal-pause");
		case "resume":
			return await command("goal-resume");
		case "auditor.on":
		case "auditor.off":
		case "auditor.inherit": {
			// Upstream keeps one per-goal boolean (`skipAuditor`); "on" and
			// "inherit" both clear it, so the three host actions map to "set the
			// desired state" rather than a blind toggle.
			const goal = core.state.goal;
			if (!goal) return { ok: false, error: actionError("not_focused", "No goal is focused in this session.") };
			if (action === "auditor.off" !== (goal.skipAuditor === true)) core.lifecycle.toggleAuditor(ctx);
			core.updateUI(ctx);
			return { ok: true };
		}
		case "audit.abort":
			core.view.abortAudit();
			core.updateUI(ctx);
			return { ok: true };
		case "refresh":
			return await command("goal-refresh");
		case "task.complete":
		case "task.reopen": {
			if (!focusedGoalId) return { ok: false, error: actionError("not_focused", "No goal is focused in this session.") };
			const taskId = params.taskId;
			if (typeof taskId !== "string" || !/^[A-Za-z0-9._:-]{1,128}$/.test(taskId)) {
				return { ok: false, error: actionError("invalid_request", "A taskId is required.") };
			}
			const evidence = typeof params.evidence === "string" ? params.evidence : undefined;
			const result = action === "task.complete"
				? completeGoalTask(core, ctx, { goalId: focusedGoalId, taskId, evidence })
				: reopenGoalTask(core, ctx, { goalId: focusedGoalId, taskId });
			if (result.ok) return { ok: true };
			const code: GoalRpcError["code"] = result.code ?? "failed";
			return { ok: false, error: actionError(code, result.message ?? "Task update failed.") };
		}
		case "focus": {
			const goalId = params.goalId;
			if (typeof goalId !== "string" || !core.state.goalsById.has(goalId)) {
				return { ok: false, error: actionError("not_found", "That goal is not open in this session.") };
			}
			core.focus.setFocus(goalId, ctx, "selected");
			return { ok: true };
		}
	}
	return { ok: false, error: actionError("unknown_action", `Unsupported goal action: ${action}`) };
}

/** The subscribed surface used by the lazy bootstrap in goal-rpc-bootstrap.ts. */
export interface GoalRpcSurface {
	handle(raw: unknown): void;
	stop(): void;
}

/**
 * Build the request handler. The bootstrap owns the subscription so this
 * module (and its dashboard imports) is only loaded by hosts that call it.
 */
export function createGoalRpcSurface(core: GoalCore): GoalRpcSurface {
	const { pi } = core;
	const events = pi.events;
	let stopped = false;
	const reply = (value: GoalRpcReply) => {
		if (stopped || !events) return;
		try { events.emit(`${GOAL_RPC_REPLY_PREFIX}${value.requestId}`, value); } catch { /* The host bus is best-effort. */ }
	};
	const handle = (raw: unknown) => {
		if (stopped || !isObject(raw)) return;
		const request = raw as Partial<GoalRpcRequest>;
		const requestId = typeof request.requestId === "string" ? request.requestId : "";
		if (!requestId || request.v !== 1 || typeof request.sessionId !== "string" || !request.method) {
			if (requestId) reply({ v: 1, requestId, ok: false, error: actionError("invalid_request", "Malformed goal RPC request.") });
			return;
		}
		// The session owner keeps the current context; a snapshot must never
		// capture an ExtensionContext in a closure, because hosts replace it.
		const ctx = (core.sessionOwner as { ctx?: ExtensionContext } | null)?.ctx ?? null;
				let sessionId = "";
		try { sessionId = ctx?.sessionManager?.getSessionId() ?? ""; } catch { sessionId = ""; }
		if (!ctx || !sessionId) {
			reply({ v: 1, requestId, ok: false, error: actionError("unavailable", "The goal extension has no active session context.") });
			return;
		}
		if (request.sessionId !== sessionId) {
			reply({ v: 1, requestId, ok: false, error: actionError("session_mismatch", "This goal session does not own the requested conversation.") });
			return;
		}
		const params = isObject(request.params) ? request.params : {};
		const run = async () => {
			try {
				if (request.method === "snapshot") {
					reply({ v: 1, requestId, ok: true, data: buildGoalRpcSnapshot(core, ctx) });
					return;
				}
				if (request.method === "action") {
					const result = await performGoalRpcAction(core, ctx, params.name, params);
					reply(result.ok
						? { v: 1, requestId, ok: true, data: { ok: true } }
						: { v: 1, requestId, ok: false, error: result.error });
					return;
				}
				reply({ v: 1, requestId, ok: false, error: actionError("unknown_method", `Unsupported goal RPC method: ${String(request.method)}`) });
			} catch (error) {
				reply({ v: 1, requestId, ok: false, error: actionError("failed", String((error as Error)?.message ?? error).slice(0, 2000)) });
			}
		};
		void run();
	};
	return {
		handle,
		stop() { stopped = true; },
	};
}
