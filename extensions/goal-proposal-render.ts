/** How pi draws a propose_goal_draft call. */
import { Text } from "@earendil-works/pi-tui";
import { extractVerificationContract } from "./goal-contract.ts";
import type { StateSlice } from "./goal-core-types.ts";
import { activeDraft } from "./goal-drafting.ts";
import { renderConfirmationTasks } from "./goal-task-confirmation.ts";
import { deriveTasksFromObjective } from "./goal-task-derive.ts";
import type { FlatTaskInput } from "./goal-task-tree.ts";
import { t } from "./i18n/index.ts";

type ProposalCore = Parameters<typeof activeDraft>[0] & StateSlice<"goal">;

/**
 * The tool-call display lands in the terminal buffer the moment the tool call
 * starts — BEFORE the confirmation dialog opens — so it is the scrollable
 * "complete presentation" of the goal. It must show the full objective
 * contract AND every task line; the dialog frame alone cannot (its
 * churn-guard bound keeps it within the terminal height).
 */
export function renderProposalCall(core: ProposalCore, args: { objective?: unknown; tasks?: unknown; auto_continue?: boolean; block_completion?: boolean } | undefined, theme: { fg(color: string, text: string): string; bold(text: string): string }): Text {
	const objective = String(args?.objective ?? "");
	let text = theme.fg("toolTitle", "propose_goal_draft ") + theme.fg("muted", objective);
	const flatTasks = Array.isArray(args?.tasks) ? (args.tasks as FlatTaskInput[]) : [];
	// A proposal shows exactly ONE task set — the set that will actually be
	// persisted. Explicit tasks are that set; a tweak without explicit tasks
	// retains the current list (mirror proposalText — never a
	// derived-from-objective phantom); a new draft without explicit tasks shows
	// the F2-derived preview derived from the SAME objective text the apply
	// path persists (extracted).
	let taskBlock: { header: string; lines: string[] } | null = null;
	if (flatTasks.length > 0) {
		taskBlock = { header: t("Tasks proposed for confirmation:"), lines: flatTasks.map((task) => `[ ] ${task.id}: ${task.title}`) };
	} else if (activeDraft(core)?.mode === "tweak") {
		const retained = core.state.goal?.taskList?.tasks;
		if (retained && retained.length > 0) {
			taskBlock = { header: t("Current task list (retained unchanged):"), lines: renderConfirmationTasks(retained, 0) };
		}
	} else {
		const derived = deriveTasksFromObjective(extractVerificationContract(objective).objective) ?? [];
		if (derived.length > 0) {
			taskBlock = { header: t("Tasks derived from the objective (confirm or ask the agent to adjust):"), lines: renderConfirmationTasks(derived, 0) };
		}
	}
	if (taskBlock) {
		text += "\n\n" + theme.fg("toolTitle", theme.bold(taskBlock.header)) + "\n" + theme.fg("toolOutput", taskBlock.lines.join("\n"));
	}
	if (args?.auto_continue === false) text += "\n\n" + theme.fg("muted", t("Automatic continuation: disabled"));
	if (args?.block_completion === true) text += "\n\n" + theme.fg("muted", t("Block completion on pending tasks: enabled"));
	return new Text(text, 0, 0);
}

