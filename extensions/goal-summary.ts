/** Plain-text views of a goal, shared by every host. */

import { commandInstructions, type GoalCommands } from "./goal-controls.ts";
import { formatDuration, formatTokenValue, statusLabel, truncateText } from "./goal-display.ts";
import { buildTaskSummary } from "./goal-policy.ts";
import { modelBudgetLine } from "./goal-accounting.ts";
import { taskIndex } from "./goal-task-index.ts";
import type { GoalRecord, GoalTask } from "./goal-record.ts";

function usageLines(goal: GoalRecord): string[] {
	return [
		`Time spent: ${formatDuration(goal.usage.activeSeconds)}`,
		`Tokens used: ${formatTokenValue(goal.usage.tokensUsed)}`,
	];
}

export function detailedSummary(goal: GoalRecord | null, commands?: GoalCommands): string {
	if (!goal) return commandInstructions("No goal is set. Use /goal <objective> or /sisyphus <objective> to start immediately.", commands);
	const lines = [
		`Goal: ${goal.objective}`,
		`Status: ${statusLabel(goal)}`,
		`Auto-continue: ${goal.autoContinue ? "on" : "off"}`,
		...usageLines(goal),
	];
	if (goal.sisyphus) {
		lines.push("Mode: Sisyphus (prompt/criteria variant; shared goal lifecycle)");
	}
	if (goal.taskList) {
		const taskSummary = buildTaskSummary(goal.taskList);
		lines.push(`Tasks: ${taskSummary}`);
		// Find first pending task at any depth (BFS)
		const queue = [...(goal.taskList.tasks ?? [])];
		let firstPending: { id: string; title: string } | undefined;
		while (queue.length > 0 && !firstPending) {
			const t = queue.shift()!;
			if (t.status === "pending") firstPending = t;
			else if (t.subtasks) queue.push(...t.subtasks);
		}
		if (firstPending) {
			lines.push(`Next pending task: ${firstPending.id} — ${firstPending.title}`);
		}
	}
	if (goal.activePath) lines.push(`File: ${goal.activePath}`);
	if (goal.archivedPath) lines.push(`Archive: ${goal.archivedPath}`);
	if (goal.stopReason) lines.push(`Stop reason: ${goal.stopReason}`);
	if (goal.pauseReason) lines.push(`Agent pause reason: ${goal.pauseReason}`);
	if (goal.pauseSuggestedAction) lines.push(`Agent suggests: ${goal.pauseSuggestedAction}`);
	return lines.join("\n");
}

/** Current + first-pending (excluding current) task pointers for concise get_goal. */
function conciseTaskPointers(goal: GoalRecord): { findCurrentTask?: GoalTask; firstPendingTask?: GoalTask } {
	if (!goal.taskList) return {};
	const index = taskIndex(goal.taskList.tasks);
	const firstPendingTask = index.pending.find(task => task.id !== goal.currentTaskId);
	const findCurrentTask = goal.currentTaskId ? index.byId.get(goal.currentTaskId) : undefined;
	return { findCurrentTask, firstPendingTask };
}

/** The compact get_goal state, under the header lines the host supplies. */
export function compactGoalLines(header: string[], view: GoalRecord): string[] {
	const lines = header;
	lines.push(`Objective: ${truncateText(view.objective, 180)}${view.objective.length > 180 ? " (full: get_goal section=objective)" : ""}`);
	if (view.taskList) {
		const { findCurrentTask, firstPendingTask } = conciseTaskPointers(view);
		if (findCurrentTask) {
			const contract = findCurrentTask.verificationContract ? ` — contract: ${truncateText(findCurrentTask.verificationContract, 240)}` : "";
			lines.push(`Current task: ${findCurrentTask.id} — ${truncateText(findCurrentTask.title, 180)}${contract}`);
		}
		if (firstPendingTask) {
			lines.push(`Next pending: ${firstPendingTask.id} — ${truncateText(firstPendingTask.title, 180)}`);
		}
		lines.push(`Tasks: ${buildTaskSummary(view.taskList)}`);
	} else if (view.currentTaskId) {
		lines.push(`Current task: ${view.currentTaskId}`);
	}
	const budget = modelBudgetLine(view);
	if (budget) lines.push(`Budget: ${budget}`);
	if ((view.status === "paused" || view.status === "blocked") && view.pauseReason) {
		lines.push(`Blocker: ${view.pauseReason}`);
	}
	return lines;
}
