import { truncateToWidth, wrapTextWithAnsi } from "./widgets/text-cache.ts";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { GoalTask } from "./goal-record.ts";
import { t, tn } from "./i18n/index.ts";
import { showChoiceDialog } from "./widgets/choice-dialog.ts";

/** Render a task tree for confirmation dialogs (structural view). */
export function renderConfirmationTasks(tasks: readonly GoalTask[], indent: number): string[] {
	const prefix = "  ".repeat(indent);
	const lines: string[] = [];
	for (const t of tasks) {
		const lw = t.lightweightSubtasks ? " (lightweight)" : "";
		const contract = t.verificationContract ? ` contract: ${t.verificationContract}` : "";
		lines.push(`${prefix}[ ] ${t.id}: ${t.title}${lw}${contract}`);
		if (t.subtasks && t.subtasks.length > 0) {
			lines.push(...renderConfirmationTasks(t.subtasks, indent + 1));
		}
	}
	return lines;
}

/**
 * Wrap one proposed-task line so it reads as a list: continuations line up
 * under the title, and a contract starts on its own row. `lead` is the indent
 * and checkbox of the first row; `rows` are the pieces to show after it.
 */
export function wrapTaskLine(line: string, width: number): { lead: string; rows: Array<{ indent: string; text: string; contract: boolean }> } {
	const [, lead = "", body = ""] = line.match(/^(\s*(?:\[.\]\s+)?)(.*)$/) ?? [];
	const [title = "", ...contract] = body.split(" contract: ");
	const indent = " ".repeat(lead.length);
	const room = Math.max(8, width - lead.length);
	const rows = wrapTextWithAnsi(title, room).map((text) => ({ indent, text, contract: false }));
	if (contract.length) rows.push(...wrapTextWithAnsi(`contract: ${contract.join(" contract: ")}`, room).map((text) => ({ indent, text, contract: true })));
	return { lead, rows };
}

/**
 * Task-only confirmation boundary (follow-up Stage 2). The complete result is
 * the user's {decision: confirm | cancel} — no auditor toggle, no
 * goal-creation wording, and no questionnaire state. `set_goal_tasks` confirms
 * the STRUCTURAL input here and merges progress only inside GoalService.apply
 * against the disk-refreshed clone. The dialog is a small self-contained
 * component with neutral, task-specific labels.
 */
export interface TaskConfirmationResult {
	decision: "confirm" | "cancel";
}

export async function showTaskConfirmation(ctx: ExtensionContext, proposalText: string): Promise<TaskConfirmationResult> {
	if (process.env.PI_GOAL_AUTO_CONFIRM === "1") return { decision: "confirm" };
	if (!ctx.hasUI) return { decision: process.env.PI_GOAL_AUTO_CONFIRM === "0" ? "cancel" : "confirm" };
	if (ctx.mode !== "rpc" && typeof ctx.ui.custom === "function") {
		const result = await showTaskListConfirmationDialog(ctx, proposalText);
		if (result) return result;
	}
	const confirmLabel = t("Confirm task list");
	const keepLabel = t("Keep current tasks");
	if (typeof ctx.ui.select !== "function") return { decision: "cancel" };
	const answer = await ctx.ui.select(`${t("Task list confirmation")}\n\n${proposalText}`, [confirmLabel, keepLabel]);
	return { decision: answer === confirmLabel ? "confirm" : "cancel" };
}

async function showTaskListConfirmationDialog(ctx: ExtensionContext, proposalText: string): Promise<TaskConfirmationResult | undefined> {
	const bodyLines = proposalText.split("\n");
	const decision = await showChoiceDialog<TaskConfirmationResult["decision"]>(ctx, {
		sections: (theme, innerWidth, terminalRows) => {
			// The overlay is 60% of the terminal and the title, options and footer take about 10 rows.
			const maxBody = terminalRows ? Math.max(3, Math.floor(terminalRows * 0.6) - 10) : 16;
			const wrapped = bodyLines.flatMap((raw) => {
				const { lead, rows } = wrapTaskLine(raw, innerWidth - 4);
				return rows.map((row, i) => "  " + theme.fg(row.contract ? "dim" : "muted", (i === 0 ? lead : row.indent) + row.text));
			});
			// Too long to show in full: one cut line per task, so every task is still listed.
			const all = wrapped.length <= maxBody ? wrapped : bodyLines.map((raw) => "  " + truncateToWidth(theme.fg("muted", raw || " "), innerWidth - 2, "…"));
			const body = all.slice(0, maxBody);
			if (all.length > maxBody) body.push("  " + theme.fg("dim", tn(all.length - maxBody, { one: "+{n} more line", other: "+{n} more lines" })));
			return [["  " + theme.bold(t("Task list confirmation"))], body];
		},
		options: [
			{ label: t("Confirm task list"), value: "confirm", description: t("Replace the current task list with this structure.") },
			{ label: t("Keep current tasks"), value: "cancel", description: t("Leave the existing task list unchanged.") },
		],
		initialIndex: 0,
		highlight: "accent",
		cancelValue: "cancel",
		cancelHint: t("keep current tasks"),
		maxHeight: "60%",
		maxWidth: 100,
	});
	return decision ? { decision } : undefined;
}
