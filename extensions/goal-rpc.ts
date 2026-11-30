import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { goalActivityEvents, type GoalLedgerEvent } from "./goal-ledger.ts";
import { progressSpec } from "./goal-task-tools.ts";
import { loadSettingsSnapshot } from "./settings/resolve.ts";
import { goalStorageContext } from "./storage/goal-root.ts";
import { GOAL_RPC_REPLY_PREFIX, type GoalRpcRequest, type GoalRpcSurface } from "./goal-rpc-bootstrap.ts";
import { deriveGoalDashboardModel, type DashboardTaskNode, type GoalDashboardModel } from "./widgets/goal-dashboard-model.ts";
import type { GoalRecord } from "./goal-record.ts";
import type { GoalCore } from "./goal-state.ts";

/**
 * The goal dashboard for hosts that cannot mount the terminal widget.
 *
 * `snapshot` returns the same derived model the terminal draws, so the two
 * cannot disagree. `action` runs a few controls through the code paths the
 * terminal and the tools already use, and returns the new snapshot, so a host
 * needs no second call. The goal is never changed here by any rule of its own.
 *
 * Trust: anything on the event bus runs in the same process, so a request is as
 * trusted as another extension. The host must ask the person before it sends an
 * action; there is no dialog in this transport.
 */

const LIMITS = { objective: 12_000, report: 12_000, contract: 2_000, evidence: 1_000, label: 200, activity: 240 };
const ACTIVITY_ITEMS = 8;
const TASK_ID = /^[A-Za-z0-9._:-]{1,128}$/;

export const GOAL_RPC_ACTIONS = ["pause", "resume", "refresh", "auditor.on", "auditor.off", "audit.abort", "focus", "task.complete"] as const;
type GoalRpcAction = (typeof GOAL_RPC_ACTIONS)[number];

export type GoalRpcErrorCode = "invalid_request" | "session_mismatch" | "unavailable" | "unknown_method" | "unknown_action"
	| "not_focused" | "not_found" | "not_active" | "rejected" | "failed";

export interface GoalRpcReply<T = unknown> {
	v: 1;
	requestId: string;
	ok: boolean;
	data?: T;
	error?: { code: GoalRpcErrorCode; message: string };
}

export interface GoalRpcSnapshot {
	v: 1;
	sessionId: string;
	at: string;
	focused: boolean;
	otherOpenGoals: number;
	tasksEnabled: boolean;
	/** Whether the terminal dashboard is expanded. */
	expanded: boolean;
	goal: null | (Pick<GoalDashboardModel, "title" | "status" | "usage" | "budget" | "taskProgress" | "scheduling" | "idlePacing" | "filePath" | "goalVerificationContract"> & {
		id: string;
		objective: string;
		currentTask?: GoalDashboardModel["currentTask"];
		/** Flat, in display order. `depth` gives the tree shape. */
		taskTree: DashboardTaskNode[];
	});
	openGoals: Array<{ id: string; title: string; status: GoalRecord["status"]; tokens: number; budget?: number }>;
	auditor: { enabled: boolean; mode: "on" | "off"; reason: string; settingsEnabled: boolean; provider?: string; model?: string; thinkingLevel?: string };
	auditorProgress?: { phase: string; label?: string; currentTool?: string; percentage?: number; elapsedMs: number };
	auditResult?: { verdict: "approved" | "disapproved" | "error"; report: string; at: string };
	recentActivity: Array<{ at: string; kind: string; text: string; marker?: string }>;
	settings: { maxAutonomousRuns?: number; idleContinuationBackoff: boolean; stallTimeoutMinutes?: number };
}

const cut = (value: string | undefined, max: number): string | undefined =>
	typeof value === "string" ? (value.length > max ? `${value.slice(0, max - 1)}…` : value) : undefined;
/** Adds a field only when it has a value, so absent data is absent on the wire. */
const maybe = <K extends string, V>(key: K, value: V | undefined | null): { [P in K]?: V } =>
	value === undefined || value === null ? {} : ({ [key]: value } as { [P in K]?: V });

function latestAuditResult(events: GoalLedgerEvent[], goalId: string): GoalRpcSnapshot["auditResult"] {
	for (let i = events.length - 1; i >= 0; i--) {
		const event = events[i]!;
		if (event.type === "audit_result" && event.goalId === goalId) return { verdict: event.verdict, report: event.report, at: event.at };
	}
	return undefined;
}

export function buildGoalRpcSnapshot(core: GoalCore, ctx: ExtensionContext): GoalRpcSnapshot {
	const settings = loadSettingsSnapshot(ctx.cwd).value;
	const shown = core.view.goalForDisplay();
	const goal = shown && core.state.focusedGoalId === shown.id ? shown : null;
	const open = core.state.openGoals();
	const otherOpenGoals = open.filter((item) => item.id !== goal?.id).length;
	const events = goal ? goalActivityEvents(goalStorageContext(ctx), goal.id) : [];
	const model = goal ? deriveGoalDashboardModel(goal, {
		commands: core.loadedCommands,
		maxAutonomousRuns: settings.maxAutonomousRuns,
		idleContinuationBackoff: settings.idleContinuationBackoff === true,
		focused: true,
		otherOpenGoals,
		ledgerEvents: events,
		activityLimit: ACTIVITY_ITEMS,
		tasksDisabled: core.state.tasksEnabled === false,
	}) : null;

	const settingsEnabled = settings.disabled !== true;
	const mode = goal?.skipAuditor === true ? "off" : "on";
	const reason = !goal ? "no focused goal" : mode === "off" ? "the auditor is off for this goal" : !settingsEnabled ? "the auditor is disabled in settings" : "enabled";
	const stored = core.view.auditResult;
	const auditResult = goal ? (stored ? { verdict: stored.verdict, report: stored.report, at: stored.at } : latestAuditResult(events, goal.id)) : undefined;
	const progress = core.view.auditProgress;

	return {
		v: 1,
		sessionId: ctx.sessionManager.getSessionId() ?? "",
		at: new Date().toISOString(),
		focused: goal !== null,
		otherOpenGoals,
		tasksEnabled: core.state.tasksEnabled !== false,
		expanded: core.view.isDashboardExpanded(),
		goal: goal && model ? {
			id: goal.id,
			title: model.title,
			objective: cut(goal.objective, LIMITS.objective) ?? "",
			status: model.status,
			usage: model.usage,
			...maybe("budget", model.budget),
			...maybe("taskProgress", model.taskProgress),
			...maybe("currentTask", model.currentTask && { ...model.currentTask, verificationContract: cut(model.currentTask.verificationContract, LIMITS.contract), evidence: cut(model.currentTask.evidence, LIMITS.evidence) }),
			taskTree: model.taskTree.map((node) => ({ ...node, verificationContract: cut(node.verificationContract, LIMITS.contract), evidence: cut(node.evidence, LIMITS.evidence) })),
			...maybe("goalVerificationContract", cut(model.goalVerificationContract, LIMITS.contract)),
			...maybe("filePath", model.filePath),
			scheduling: model.scheduling,
			...maybe("idlePacing", model.idlePacing),
		} : null,
		openGoals: open.map((item) => ({
			id: item.id,
			title: item.objective.trim().split("\n")[0]?.slice(0, LIMITS.label) ?? "",
			status: item.status,
			tokens: item.usage.tokensUsed,
			...maybe("budget", item.tokenBudget),
		})),
		auditor: { enabled: goal !== null && mode === "on" && settingsEnabled, mode, reason, settingsEnabled, ...maybe("provider", settings.provider), ...maybe("model", settings.model), ...maybe("thinkingLevel", settings.thinkingLevel) },
		...(progress ? { auditorProgress: {
			phase: progress.phase,
			...maybe("label", cut(progress.label, LIMITS.label)),
			...maybe("currentTool", cut(progress.currentTool, LIMITS.label)),
			...maybe("percentage", typeof progress.percentage === "number" ? Math.max(0, Math.min(100, Math.round(progress.percentage))) : undefined),
			elapsedMs: Math.max(0, Math.round(progress.elapsedMs)),
		} } : {}),
		...(auditResult ? { auditResult: { ...auditResult, report: cut(auditResult.report, LIMITS.report) ?? "" } } : {}),
		recentActivity: (model?.recentActivity ?? []).slice(-ACTIVITY_ITEMS).map((item) => ({ at: item.at, kind: item.kind, text: cut(item.text, LIMITS.activity) ?? "", ...maybe("marker", item.marker) })),
		settings: { ...maybe("maxAutonomousRuns", settings.maxAutonomousRuns), idleContinuationBackoff: settings.idleContinuationBackoff === true, ...maybe("stallTimeoutMinutes", settings.stallTimeoutMinutes) },
	};
}

type ActionResult = { ok: true } | { ok: false; error: NonNullable<GoalRpcReply["error"]> };
const fail = (code: GoalRpcErrorCode, message: string): ActionResult => ({ ok: false, error: { code, message } });

/**
 * Runs one control. Each goes through what the terminal already uses, so its
 * rules apply here too. Nothing here opens a dialog; controls that need one
 * (drafting, tweaking, clearing, settings) are not available.
 */
async function runAction(core: GoalCore, ctx: ExtensionContext, name: unknown, params: Record<string, unknown>): Promise<ActionResult> {
	if (typeof name !== "string" || !(GOAL_RPC_ACTIONS as readonly string[]).includes(name)) return fail("unknown_action", `Unknown goal action: ${String(name)}`);
	const action = name as GoalRpcAction;
	const goal = core.state.goal;
	switch (action) {
		case "pause":
		case "resume":
		case "refresh": {
			if (!core.invokeGoalCommand) return fail("unavailable", "Goal commands are not loaded in this session.");
			await core.invokeGoalCommand(`goal-${action}`, "", ctx);
			return { ok: true };
		}
		case "auditor.on":
		case "auditor.off": {
			if (!goal) return fail("not_focused", "No goal is focused in this session.");
			// The terminal only toggles. A host names the state it wants.
			if ((action === "auditor.off") !== (goal.skipAuditor === true)) core.lifecycle.toggleAuditor(ctx);
			return { ok: true };
		}
		case "audit.abort":
			core.view.abortAudit();
			return { ok: true };
		case "focus": {
			const goalId = params.goalId;
			if (typeof goalId !== "string" || !core.state.goalsById.has(goalId)) return fail("not_found", "That goal is not open in this session.");
			core.focus.setFocus(goalId, ctx, "selected");
			return { ok: true };
		}
		case "task.complete": {
			if (!goal) return fail("not_focused", "No goal is focused in this session.");
			if (goal.status !== "active") return fail("not_active", `Tasks can only be completed on an active goal (this one is ${goal.status}).`);
			const taskId = params.taskId;
			if (typeof taskId !== "string" || !TASK_ID.test(taskId)) return fail("invalid_request", "A taskId is required.");
			const evidence = typeof params.evidence === "string" ? params.evidence : undefined;
			// The same checks as `update_goal_task`: contract evidence, subtasks, not already done or skipped.
			const result = core.goalService.updateTask(ctx, progressSpec({ task_id: taskId, status: "complete", evidence }, core, ctx));
			if (!result.ok) return fail("rejected", result.message);
			return { ok: true };
		}
	}
}

export function createGoalRpcSurface(core: GoalCore): GoalRpcSurface {
	const events = core.pi.events;
	let stopped = false;
	const reply = (requestId: string, value: Omit<GoalRpcReply, "v" | "requestId">) => {
		if (stopped || !events) return;
		try { events.emit(`${GOAL_RPC_REPLY_PREFIX}${requestId}`, { v: 1, requestId, ...value }); } catch { /* The bus is best effort. */ }
	};
	const error = (requestId: string, code: GoalRpcErrorCode, message: string) => reply(requestId, { ok: false, error: { code, message } });

	async function answer(request: GoalRpcRequest, ctx: ExtensionContext): Promise<void> {
		const { requestId } = request;
		try {
			if (request.method === "snapshot") return reply(requestId, { ok: true, data: buildGoalRpcSnapshot(core, ctx) });
			if (request.method !== "action") return error(requestId, "unknown_method", `Unknown goal RPC method: ${String(request.method)}`);
			const params = request.params && typeof request.params === "object" ? request.params : {};
			const result = await runAction(core, ctx, params.name, params);
			if (!result.ok) return reply(requestId, { ok: false, error: result.error });
			core.updateUI(ctx);
			reply(requestId, { ok: true, data: { ok: true, snapshot: buildGoalRpcSnapshot(core, ctx) } });
		} catch (caught) {
			error(requestId, "failed", String((caught as Error)?.message ?? caught).slice(0, 2000));
		}
	}

	return {
		handle(raw) {
			if (stopped || !raw || typeof raw !== "object") return;
			const request = raw as Partial<GoalRpcRequest>;
			const requestId = typeof request.requestId === "string" ? request.requestId : "";
			if (!requestId) return;
			if (request.v !== 1 || typeof request.sessionId !== "string" || typeof request.method !== "string") return error(requestId, "invalid_request", "Malformed goal RPC request.");
			// Read the owner each time: a host replaces its context on reload, so none is kept.
			const ctx = (core.sessionOwner as { ctx?: ExtensionContext } | null)?.ctx;
			let sessionId = "";
			try { sessionId = ctx?.sessionManager.getSessionId() ?? ""; } catch { /* A stale context counts as no session. */ }
			if (!ctx || !sessionId) return error(requestId, "unavailable", "The goal extension has no active session.");
			if (request.sessionId !== sessionId) return error(requestId, "session_mismatch", "This goal session does not own the requested conversation.");
			void answer(request as GoalRpcRequest, ctx);
		},
		stop() { stopped = true; },
	};
}
