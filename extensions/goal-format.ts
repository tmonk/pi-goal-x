import { commandInstructions, type GoalCommands } from "./goal-controls.ts";
import {
	formatDuration,
	formatTokenValue,
	statusLabel,
	truncateText,
} from "./goal-display.ts";
import { buildTaskSummary } from "./goal-policy.ts";
import { countTaskSubtree } from "./goal-task-count.ts";
import { latestAuditorResultForGoal, latestAuditForGoal, latestEventsForGoal, type GoalLedgerEvent } from "./goal-ledger.ts";
import { extractGoalIdFromInjectedMessage } from "./goal-messages.ts";
import {
	asRecord,
	summarizeGoal,
	type GoalRecord,
	type GoalStateEntry,
	type GoalTask,
} from "./goal-record.ts";

export { STATE_ENTRY, FOCUS_ENTRY, GOAL_EVENT_ENTRY, GOAL_AUDIT_ENTRY } from "./goal-startup.ts";
import { GOAL_EVENT_ENTRY } from "./goal-startup.ts";

export { oneLineSummary } from "./goal-display.ts";

// Reading injected goal messages and assistant turns lives in goal-messages.ts;
// these names stay importable from here.
export {
	assistantTurnTokens,
	extractGoalIdFromInjectedMessage,
	hasAbortedAssistantMessage,
	hasErrorAssistantMessage,
	hasNetworkErrorAssistantMessage,
	isAbortedAssistantMessage,
	isErrorAssistantMessage,
	isMeaningfulProgressToolCall,
	isNetworkErrorAssistantMessage,
	providerErrorText,
} from "./goal-messages.ts";

// ---------- summaries ----------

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

// ---------- entry / render helpers ----------

export function goalDetails(goal: GoalRecord | null, resultDetail?: string): GoalStateEntry {
	return { version: 3, goal: goal ? summarizeGoal(goal) : null, ...(resultDetail ? { resultDetail } : {}) };
}

/**
 * Whether a goal's auto-continue can start another turn after this one. `pi -p` (print and
 * JSON mode) exits when the agent stops, so a tool that ends the turn "for the continuation"
 * would end the whole run. In those modes the model carries on in the same turn instead.
 */
export function canContinueAfterTurn(ctx: { mode?: string }): boolean {
	return ctx.mode !== "print" && ctx.mode !== "json";
}

/** A `pi -p` or `--mode json` command line run, which ends when the agent stops. An SDK host also reports "print" but lives on; Pi's command line names its process. */
export function isOneShotRun(ctx: { mode?: string }): boolean {
	return !canContinueAfterTurn(ctx) && process.title === "pi";
}

/** A plain text tool result carrying the goal state; `terminate` is included only when given. */
export function goalTextResult(text: string, goal: GoalRecord | null, terminate?: boolean) {
	return { content: [{ type: "text" as const, text }], details: goalDetails(goal), ...(terminate === undefined ? {} : { terminate }) };
}

export interface GoalAuditEventDetails {
	phase: "started" | "approved" | "rejected" | "skipped";
	goalId: string;
	auditor?: string;
}

export function goalEventMessageId(message: { customType?: string; details?: unknown; content?: unknown }): string | null {
	if (message.customType !== GOAL_EVENT_ENTRY) return null;
	const details = asRecord(message.details);
	const goalId = details && typeof details.goalId === "string" ? details.goalId : null;
	if (goalId) return goalId;
	return typeof message.content === "string" ? extractGoalIdFromInjectedMessage(message.content) : null;
}

/**
 * E1: per-goal history block (last audit verdict + recent lifecycle events)
 * surfaced by get_goal and /goal-status; the ledger already records it.
 */
export function buildGoalHistoryBlock(goal: GoalRecord | null, ledgerEvents: GoalLedgerEvent[]): string {
	if (!goal) return "";
	const lines: string[] = [];
	const audit = latestAuditorResultForGoal(ledgerEvents, goal.id);
	if (latestAuditForGoal(ledgerEvents, goal.id)?.type === "audit_started") lines.push("Latest audit: no recorded result.");
	if (audit) {
		lines.push(`Last audit: ${audit.verdict} (${audit.at.slice(0, 10)}) — ${truncateText(audit.report, 90)}`);
	}
	const recent = latestEventsForGoal(ledgerEvents, goal.id, 6);
	if (recent.length > 0) {
		lines.push("Recent events:");
		for (const event of recent) {
			lines.push(`  ${event.at.slice(11, 19)} ${event.type}`);
		}
	}
	return lines.join("\n");
}

/**
 * F1: task-detail block mirroring the widget — counts, next pending with
 * contracts, recent completions with evidence. Used by get_goal.
 */
export function buildGoalTaskDetailBlock(goal: GoalRecord): string {
	if (!goal.taskList || goal.taskList.tasks.length === 0) return "";
	const { total, complete, skipped } = countTaskSubtree(goal.taskList.tasks);
	const lines: string[] = [];
	const header = `${complete}/${total} tasks complete${skipped > 0 ? ` (${skipped} skipped)` : ""}`;
	const pending: Array<{ task: GoalTask; depth: number }> = [];
	const recent: GoalTask[] = [];
	(function walk(tasks: GoalTask[], depth: number): void {
		for (const t of tasks) {
			if (t.status === "pending") pending.push({ task: t, depth });
			if (t.status === "complete" && recent.length < 2) recent.push(t);
			if (t.subtasks && t.subtasks.length > 0) walk(t.subtasks, depth + 1);
		}
	})(goal.taskList.tasks, 0);
	lines.push(`Tasks: ${header}`);
	for (const entry of pending.slice(0, 3)) {
		lines.push(`${"  ".repeat(entry.depth)}[ ] ${entry.task.id}: ${entry.task.title}`);
		if (entry.task.verificationContract) lines.push(`${"  ".repeat(entry.depth + 1)}contract: ${entry.task.verificationContract}`);
	}
	if (pending.length > 3) lines.push(`(+${pending.length - 3} more pending — expand the dashboard with Ctrl+Shift+T)`);
	for (const t of recent) {
		lines.push(`[x] ${t.id}: ${t.title}${t.evidence ? ` — ${t.evidence}` : ""}`);
	}
	return lines.join("\n");
}
