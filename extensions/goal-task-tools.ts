/**
 * The `set_goal_tasks` and `update_goal_task` tools. Tree conversion and
 * merging live in goal-task-tree.ts.
 */

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import type { GoalTaskUpdateSpec } from "./goal-service.ts";
import type {
	GoalDiskSync,
	GoalFocusedGoalAccess,
	GoalModalAccess,
	GoalOperationGuard,
	GoalTurnStopMarker,
	GoalUiRefresh,
	HostSlice,
	ServiceSlice,
} from "./goal-core-types.ts";

/** What the task tools read and change. */
type TaskToolsCore = HostSlice<"registerTool"> &
	GoalFocusedGoalAccess &
	GoalOperationGuard &
	GoalModalAccess &
	GoalUiRefresh &
	GoalDiskSync &
	GoalTurnStopMarker &
	ServiceSlice<"apply" | "updateTask" | "updateTasks">;
import { canContinueAfterTurn, goalDetails } from "./goal-format.ts";
import { statusLabel } from "./goal-display.ts";
import { loadGoalSettings } from "./settings/resolve.ts";
import { buildTaskSummary, checkSubtasksComplete, findTaskInTree, skipAllSubtasks } from "./goal-policy.ts";
import { showTaskConfirmation, type TaskConfirmationResult } from "./goal-task-confirmation.ts";
import { defineTool, SET_GOAL_TASKS_SPEC, UPDATE_GOAL_TASK_SPEC } from "./goal-tool-specs.ts";
import { normalizeTaskProgress, type TaskProgressInput } from "./goal-tool-inputs.ts";
export type { TaskProgressInput } from "./goal-tool-inputs.ts";
import { nowIso, currentTaskIdIsPending, type GoalTask } from "./goal-record.ts";
import { convertFlatTasks, countTasks, mergeTasksWithExisting, renderTaskLines, type FlatTaskInput } from "./goal-task-tree.ts";
import { inTurn } from "./goal-startup.ts";

/** The checks and the change for one task progress step. `update_goal_task` and the host RPC share it. */
export function progressSpec(input: TaskProgressInput, core: TaskToolsCore, ctx: ExtensionContext): GoalTaskUpdateSpec {
	const settings = loadGoalSettings(ctx.cwd);
	const now = nowIso();
	const evidence = input.evidence?.trim().slice(0, 200) || undefined;
	const reason = input.reason?.trim();
	return {
		taskId: input.task_id, focusToken: core.state.focusToken(core.state.goal!.id),
		...(input.status === "start" ? {setCurrentTaskId: input.task_id} : {}),
		validate: task => {
			if (input.status === "start" && task.status !== "pending") return {ok: false, message: `Task "${task.id}" is ${task.status}; only pending tasks can be started.`};
			if (input.status !== "start" && task.status === "complete") return {ok: false, message: `Task "${task.id}" is already complete and cannot be reopened.`};
			if (input.status === "complete") {
				if (task.status === "skipped") return {ok: false, message: `Task "${task.id}" was already skipped.`};
				if (!settings.disableContracts && task.verificationContract && !evidence) return {ok: false, message: `Task "${task.id}" has a verification contract; provide evidence to complete it.`};
				const gate = checkSubtasksComplete(task);
				if (gate) return {ok: false, message: gate};
			}
			if (input.status === "skipped" && !reason) return {ok: false, message: "status=skipped requires a non-empty reason."};
			if (input.status === "pending" && task.status !== "skipped") return {ok: false, message: "Only skipped tasks can be reopened with status=pending."};
			return {ok: true};
		},
		update: task => {
			if (input.status === "start") return task;
			if (input.status === "complete") return {...task, status: "complete", completedAt: now, evidence};
			if (input.status === "skipped") {
				const next: GoalTask = {...task, status: "skipped", skippedAt: now, skipReason: reason};
				return task.subtasks?.length && !task.lightweightSubtasks ? skipAllSubtasks(next, now, reason!) : next;
			}
			const {skippedAt, skipReason, ...rest} = task;
			return {...rest, status: "pending"};
		},
		ledger: written => {
			const base = {goalId: written.id, taskId: input.task_id, at: written.updatedAt};
			if (input.status === "start") return [{...base, type: "task_started"}];
			if (input.status === "complete") return [{...base, type: "task_complete", evidence}];
			if (input.status === "skipped") return [{...base, type: "task_skipped", reason: reason!}];
			return [{...base, type: "task_reopened"}];
		},
	};
}

// ── Tool registration ─

export function registerTaskTools(core: TaskToolsCore): void {
	const { pi } = core;

	// ── set_goal_tasks: flat parent-linked structural task-tree tool ───────────
	pi.registerTool(defineTool({
		...SET_GOAL_TASKS_SPEC,
		async execute(_toolCallId, params, _signal, _onUpdate, ctx) {
			const reply = (text: string) => ({ content: [{ type: "text" as const, text }], details: goalDetails(core.state.goal) });
			core.reconcileFocusedGoalFromDisk(ctx);
			if (!core.state.goal) return reply("No goal is set; set_goal_tasks requires a focused active or paused goal.");
			if (loadGoalSettings(ctx.cwd).disableTasks) return reply("set_goal_tasks is disabled by settings (disableTasks: true).");
			if (core.state.goal.status !== "active" && core.state.goal.status !== "paused") {
				return reply(`set_goal_tasks applies to an active or paused goal; this goal is ${statusLabel(core.state.goal)}.`);
			}
			const settings = loadGoalSettings(ctx.cwd);
			const converted = convertFlatTasks(params.tasks as FlatTaskInput[], { maxSubtaskDepth: settings.subtaskDepth });
			if (!converted.ok) return reply(converted.message);
			const blockCompletion = params.block_completion === true;
			const now = nowIso();

			// Render the proposed STRUCTURAL tree for the confirmation dialog.
			// Progress merge happens inside GoalService.apply against the
			// disk-refreshed clone.
			const taskLines = renderTaskLines(converted.tasks);
			const gateLabel = blockCompletion ? " (blockCompletion enabled)" : "";
			const proposalText = [`Proposed task list${gateLabel}:`, "", ...taskLines].join("\n");
			const taskListFocus = core.state.focusToken(core.state.goal.id);
			// Task-only confirmation: the complete result is the user's decision.
			// No auditor toggle and no goal-state mutation happen here.
			core.state.enterModal();
			let dialogResult: TaskConfirmationResult;
			try {
				dialogResult = await showTaskConfirmation(ctx, proposalText);
			} finally {
				core.state.exitModal();
			}
			if (!core.state.isTokenCurrent(taskListFocus)) {
				return core.state.cancelledResult("Task list proposal", taskListFocus);
			}
			if (dialogResult.decision !== "confirm") return reply("Task list kept unchanged.");
			const applyResult = core.goalService.apply(ctx, {
				reconcile: false,
				focusToken: taskListFocus,
				refreshFromDisk: true,
				// Merge the confirmed structural input against the disk-refreshed
				// clone so a concurrent external edit is preserved unless the
				// requested operation changes the same task.
				mutate: (g) => {
					const merged = mergeTasksWithExisting(g.taskList?.tasks, converted.tasks);
					// Keep currentTaskId only when the same id remains pending;
					// otherwise clear it. Dashboard state recomputes on the next render.
					const currentTaskId =
						g.currentTaskId && currentTaskIdIsPending(merged, g.currentTaskId) ? g.currentTaskId : undefined;
					return { ...g, currentTaskId, taskList: { tasks: merged, blockCompletion, proposedAt: now }, updatedAt: now };
				},
				ledger: (written) => [{
					type: "task_list_set",
					goalId: written.id,
					taskCount: countTasks(written.taskList?.tasks),
					blockCompletion,
					at: written.updatedAt,
				}],
			});
			if (!applyResult.ok) {
				// A stale writer receives a typed conflict carrying the current
				// revision; whole-tree replacement is authoritative and must not
				// silently merge unknown new structure (follow-up Stage 4).
				return reply(`Task list not applied: ${applyResult.message ?? "the state mutation was rejected"}. Review the current goal and re-propose the task list.`);
			}
			// Confirming ends the turn so the continuation starts with the new tasks.
			const endsTurn = canContinueAfterTurn(ctx);
			if (endsTurn) core.runtime.markTurnStopped(core.state.goal.id);
			core.updateUI(ctx);
			const confirmedCount = countTasks(core.state.goal.taskList?.tasks);
			return { ...reply(`Task list set and confirmed. ${confirmedCount} task${confirmedCount === 1 ? "" : "s"}.${gateLabel}`), terminate: endsTurn };
		},
	}));

	// ── update_goal_task: discriminated per-task status tool ───────────────────
	pi.registerTool(defineTool({
		...UPDATE_GOAL_TASK_SPEC,
		async execute(_toolCallId, rawParams, _signal, _onUpdate, ctx) {
			const reply = (text: string) => ({ content: [{ type: "text" as const, text }], details: goalDetails(core.state.goal) });
			const normalized = normalizeTaskProgress(rawParams);
			if (!normalized.ok) return reply(normalized.message);
			core.reconcileFocusedGoalFromDisk(ctx);
			if (loadGoalSettings(ctx.cwd).disableTasks) return reply("update_goal_task is disabled by settings (disableTasks: true).");
			// update_goal_task applies only to an active goal; invalid lifecycle
			// calls return a state-aware failure.
			if (!core.state.goal) return reply("No goal is focused.");
			if (core.state.goal.status !== "active") return reply(`update_goal_task applies only to an active goal (current status: ${core.state.goal.status}).`);
			// Your module may refuse to start a task, or add a note to the answer.
			const starting = async (ids: string[]): Promise<{ block?: string; note: string }> => {
				const module = loadGoalSettings(ctx.cwd).module;
				if (!module || !ids.length) return { note: "" };
				const hooks = await inTurn(() => import("./goal-hooks.ts"));
				const goal = await hooks.hookGoal(core, ctx, core.state.goal!.id, core.state.goal!.objective);
				const notes: string[] = [];
				for (const id of ids) {
					const outcome = await hooks.runDecisionHooks(module, "beforeTaskStart", goal.taskTree?.find(node => node.id === id) ?? { id }, { goal, cwd: ctx.cwd });
					if (outcome.block) return { block: `Task ${id} was not started: ${outcome.block}`, note: "" };
					notes.push(...outcome.notes);
				}
				return { note: notes.length ? ` Notes from your module: ${notes.join(" ")}` : "" };
			};
			if (normalized.batch) {
				const updates = normalized.updates;
				const hook = await starting(updates.filter(u => u.status === "start").map(u => u.task_id));
				if (hook.block) return reply(hook.block);
				const result = core.goalService.updateTasks(ctx, updates.map(u => progressSpec(u, core, ctx)));
				if (!result.ok) return reply(result.message);
				core.updateUI(ctx);
				return reply(`${updates.map(u => `${u.task_id} ${u.status}`).join("; ")}. ${buildTaskSummary(result.goal.taskList!)}.${hook.note}`);
			}
			if (!core.state.goal.taskList) return reply("The goal has no task list.");

			const params = normalized.updates[0]!;
			const settings = loadGoalSettings(ctx.cwd);
			const now = nowIso();
			const taskId = params.task_id;
			const taskFocus = core.state.focusToken(core.state.goal.id);
			/** Apply one task update; on success refresh the UI and report `done()`. */
			const updateOne = (spec: Omit<GoalTaskUpdateSpec, "focusToken" | "taskId">, done: () => string) => {
				const result = core.goalService.updateTask(ctx, { focusToken: taskFocus, taskId, ...spec });
				if (!result.ok) return reply(result.message);
				core.updateUI(ctx);
				return reply(done());
			};
			const summary = () => buildTaskSummary(core.state.goal!.taskList!);

			if (params.status === "start") {
				const hook = await starting([taskId]);
				if (hook.block) return reply(hook.block);
				return updateOne({
					validate: (task) => {
						if (task.status !== "pending") {
							return { ok: false, message: `Task "${taskId}" is ${task.status}; only pending tasks can be started.` };
						}
						return { ok: true };
					},
					update: (task) => task,
					// Set explicit execution focus; a later start replaces it, and
					// completing/skipping this task clears it.
					setCurrentTaskId: taskId,
					ledger: (written) => [{ type: "task_started", goalId: written.id, taskId, at: written.updatedAt }],
				}, () => {
					// Surface the task contract so the next continuation prompt and
					// the dashboard can show what starting this task requires.
					const started = findTaskInTree(core.state.goal!.taskList?.tasks ?? [], taskId);
					const contract = started?.verificationContract ? ` Contract: ${started.verificationContract}` : "";
					return `Started ${taskId}${contract}. ${summary()}.${hook.note}`;
				});
			}

			if (params.status === "complete") {
				const evidence = params.evidence?.trim().slice(0, 200) || undefined;
				return updateOne({
					validate: (task) => {
						if (task.status === "complete") return { ok: false, message: `Task "${taskId}" is already complete.` };
						if (task.status === "skipped") return { ok: false, message: `Task "${taskId}" was already skipped.` };
						if (!settings.disableContracts && task.verificationContract && !evidence) {
							return { ok: false, message: `Task "${taskId}" has a verification contract; provide evidence to complete it.` };
						}
						const subtaskGate = checkSubtasksComplete(task);
						if (subtaskGate) return { ok: false, message: subtaskGate };
						return { ok: true };
					},
					update: (task) => ({ ...task, status: "complete" as const, completedAt: now, evidence }),
					ledger: (written) => [{ type: "task_complete", goalId: written.id, taskId, evidence, at: written.updatedAt }],
				}, () => `${taskId} complete. ${summary()}.`);
			}

			if (params.status === "skipped") {
				const reason = params.reason?.trim();
				if (!reason) return reply("update_goal_task(status=skipped) requires a non-empty reason.");
				return updateOne({
					validate: (task) => {
						if (task.status === "complete") return { ok: false, message: `Task "${taskId}" is already complete.` };
						return { ok: true };
					},
					update: (task) => {
						const base = { ...task, status: "skipped" as const, skippedAt: now, skipReason: reason };
						if (task.subtasks && task.subtasks.length > 0 && !task.lightweightSubtasks) {
							return skipAllSubtasks(base, now, reason);
						}
						return base;
					},
					ledger: (written) => [{ type: "task_skipped", goalId: written.id, taskId, reason, at: written.updatedAt }],
				}, () => `${taskId} skipped. ${summary()}.`);
			}

			// status === "pending": reopen a skipped task; completed tasks are immutable.
			return updateOne({
				validate: (task) => {
					if (task.status === "complete") {
						return { ok: false, message: `Task "${taskId}" is complete and cannot be reopened through update_goal_task.` };
					}
					if (task.status !== "skipped") {
						return { ok: false, message: `Task "${taskId}" is not skipped; only skipped tasks can be reopened with status=pending.` };
					}
					return { ok: true };
				},
				update: (task) => {
					const { skippedAt, skipReason, ...rest } = task;
					return { ...rest, status: "pending" as const };
				},
				ledger: (written) => [{ type: "task_reopened", goalId: written.id, taskId, at: written.updatedAt }],
			}, () => `${taskId} reopened. ${summary()}.`);
		},
	}));

}
