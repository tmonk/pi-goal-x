import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { checkSubtasksComplete, findTaskInTree } from "./goal-policy.ts";
import { nowIso } from "./goal-record.ts";
import { loadGoalSettings } from "./settings/resolve.ts";
import type { GoalCore } from "./goal-state.ts";

/**
 * Headless task mutations used by the host RPC bridge (goal-rpc.ts). They go
 * through the same goal-service boundary and apply the same gates as
 * `update_goal_task`: active goal only, verification contracts need evidence
 * unless contracts are disabled, and parent tasks wait for their children.
 * The TUI has no task toggle of its own, so this module stays free of UI code
 * and never opens a dialog.
 */
export interface GoalTaskActionResult {
	ok: boolean;
	message?: string;
	/** Stable machine-readable reason; the RPC bridge forwards it to hosts. */
	code?: "not_found" | "not_active" | "no_tasks" | "already_complete" | "not_complete" | "evidence_required" | "subtasks_incomplete" | "skip_requires_update";
}

function failure(code: NonNullable<GoalTaskActionResult["code"]>, message: string): GoalTaskActionResult {
	return { ok: false, code, message };
}

export function completeGoalTask(
	core: GoalCore,
	ctx: ExtensionContext,
	options: { goalId: string; taskId: string; evidence?: string },
): GoalTaskActionResult {
	const goal = core.state.goalsById.get(options.goalId);
	if (!goal) return failure("not_found", `Goal ${options.goalId} not found in this session.`);
	if (goal.status !== "active") return failure("not_active", `Task updates apply only to an active goal (current status: ${goal.status}).`);
	if (!goal.taskList) return failure("no_tasks", "The goal has no task list.");
	const task = findTaskInTree(goal.taskList.tasks, options.taskId);
	if (!task) return failure("not_found", `Task "${options.taskId}" not found.`);
	if (task.status === "complete") return failure("already_complete", `Task "${options.taskId}" is already complete.`);
	if (task.status === "skipped") return failure("skip_requires_update", `Task "${options.taskId}" is skipped; change it with /goal-tweak or update_goal_task.`);

	const settings = loadGoalSettings(ctx.cwd);
	const evidence = options.evidence?.trim().slice(0, 200) || undefined;
	if (!settings.disableContracts && task.verificationContract && !evidence) {
		return failure("evidence_required", `Task "${options.taskId}" has a verification contract; provide evidence to complete it.`);
	}
	const subtaskGate = checkSubtasksComplete(task);
	if (subtaskGate) return failure("subtasks_incomplete", subtaskGate);

	const now = nowIso();
	const result = core.goalService.updateTask(ctx, {
		focusToken: core.state.focusToken(goal.id),
		taskId: options.taskId,
		validate: (candidate) => {
			if (candidate.status === "complete") return { ok: false, message: `Task "${options.taskId}" is already complete.` };
			return { ok: true };
		},
		update: (candidate) => ({ ...candidate, status: "complete" as const, completedAt: now, evidence }),
		ledger: (written) => [{ type: "task_complete", goalId: written.id, taskId: options.taskId, evidence, at: written.updatedAt }],
	});
	if (!result.ok) return { ok: false, message: result.message };
	core.updateUI(ctx);
	return { ok: true };
}

export function reopenGoalTask(
	core: GoalCore,
	ctx: ExtensionContext,
	options: { goalId: string; taskId: string },
): GoalTaskActionResult {
	const goal = core.state.goalsById.get(options.goalId);
	if (!goal) return failure("not_found", `Goal ${options.goalId} not found in this session.`);
	if (goal.status !== "active") return failure("not_active", `Task updates apply only to an active goal (current status: ${goal.status}).`);
	if (!goal.taskList) return failure("no_tasks", "The goal has no task list.");
	const task = findTaskInTree(goal.taskList.tasks, options.taskId);
	if (!task) return failure("not_found", `Task "${options.taskId}" not found.`);
	if (task.status === "skipped") return failure("skip_requires_update", `Task "${options.taskId}" is skipped; change it with /goal-tweak or update_goal_task.`);
	if (task.status !== "complete") return failure("not_complete", `Task "${options.taskId}" is not complete.`);

	const result = core.goalService.updateTask(ctx, {
		focusToken: core.state.focusToken(goal.id),
		taskId: options.taskId,
		validate: () => ({ ok: true }),
		update: (candidate) => ({ ...candidate, status: "pending" as const, completedAt: undefined, evidence: undefined }),
		ledger: (written) => [{ type: "task_reopened", goalId: written.id, taskId: options.taskId, at: written.updatedAt }],
	});
	if (!result.ok) return { ok: false, message: result.message };
	core.updateUI(ctx);
	return { ok: true };
}
