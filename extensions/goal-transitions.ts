/** How a goal changes, with no storage: each host saves the result its own way. */

import { currentTaskIdIsPending, nowIso, type GoalRecord, type GoalTask } from "./goal-record.ts";
import { checkSubtasksComplete, skipAllSubtasks } from "./goal-policy.ts";
import type { TaskProgressInput } from "./goal-tool-inputs.ts";
import type { GoalTaskUpdateSpec } from "./goal-service-types.ts";
import { mergeTasksWithExisting } from "./goal-task-tree.ts";

export function completedGoal(goal: GoalRecord): GoalRecord {
	return { ...goal, status: "complete", stopReason: "agent", updatedAt: nowIso() };
}

export function blockedGoal(goal: GoalRecord, reason: string): GoalRecord {
	return { ...goal, status: "blocked", stopReason: "agent", pauseReason: reason, updatedAt: nowIso() };
}

export function agentPausedGoal(goal: GoalRecord, reason: string, suggestedAction: string | undefined): GoalRecord {
	return { ...goal, status: "paused", autoContinue: false, stopReason: "agent", pauseReason: reason, pauseSuggestedAction: suggestedAction, updatedAt: nowIso() };
}

/** Replace the task tree, keeping progress by id and the current task while it is still pending. */
export function withTaskList(goal: GoalRecord, tasks: GoalTask[], blockCompletion: boolean, now: string): GoalRecord {
	const merged = mergeTasksWithExisting(goal.taskList?.tasks, tasks);
	const currentTaskId = goal.currentTaskId && currentTaskIdIsPending(merged, goal.currentTaskId) ? goal.currentTaskId : undefined;
	return { ...goal, currentTaskId, taskList: { tasks: merged, blockCompletion, proposedAt: now }, updatedAt: now };
}

/** The checks and the change for one task progress step. */
export function taskProgressSpec(input: TaskProgressInput, disableContracts = false): GoalTaskUpdateSpec {
	const now = nowIso();
	const evidence = input.evidence?.trim().slice(0, 200) || undefined;
	const reason = input.reason?.trim();
	return {
		taskId: input.task_id,
		...(input.status === "start" ? {setCurrentTaskId: input.task_id} : {}),
		validate: task => {
			if (input.status === "start" && task.status !== "pending") return {ok: false, message: `Task "${task.id}" is ${task.status}; only pending tasks can be started.`};
			if (input.status !== "start" && task.status === "complete") return {ok: false, message: `Task "${task.id}" is already complete and cannot be reopened.`};
			if (input.status === "complete") {
				if (task.status === "skipped") return {ok: false, message: `Task "${task.id}" was already skipped.`};
				if (!disableContracts && task.verificationContract && !evidence) return {ok: false, message: `Task "${task.id}" has a verification contract; provide evidence to complete it.`};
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
