/**
 * Scroll state for the widget's two task lists: the compact top-level list
 * and the expanded tree. The viewport maths is in task-viewport.ts;
 * this holds the mutable offsets and the re-anchor rule.
 */

import type { GoalDashboardSettings } from "../settings/schema.ts";
import type { GoalDashboardModel } from "./goal-dashboard-model.ts";
import {
	anchoredScrollOffset,
	clampScrollOffset,
	compactRowBudget,
	compactTaskList,
	expandedTaskViewportRows,
	latestCompletedNodeIndex,
	maxScrollOffset,
	taskViewportPageSize,
} from "./task-viewport.ts";

export type ScrollKey = "up" | "down" | "pageUp" | "pageDown" | "home" | "end";

/** Move a task-list scroll offset by one key press, clamped to the list. */
export function scrollBy(key: ScrollKey, offset: number, length: number, rows: number): number {
	let next = clampScrollOffset(offset, length, rows);
	if (key === "up") next -= 1;
	else if (key === "down") next += 1;
	else if (key === "pageUp") next -= taskViewportPageSize(rows);
	else if (key === "pageDown") next += taskViewportPageSize(rows);
	else if (key === "home") next = 0;
	else if (key === "end") next = maxScrollOffset(length, rows);
	return clampScrollOffset(next, length, rows);
}

export class TaskScroll {
	compactOffset = 0;
	expandedOffset = 0;
	/** Rows of the expanded window when the terminal is too short for the width's default. */
	expandedRows: number | undefined;
	private lastAnchor: string | undefined;

	/**
	 * Re-anchor rule: when the goal, the current task or the latest completion
	 * changes, or a window changes size, reset both viewports to the anchored
	 * defaults so the current task stays visible. Between such events the
	 * user's manual scroll position is kept.
	 */
	reanchor(model: GoalDashboardModel | null, width: number, dash: GoalDashboardSettings = {}): void {
		const tree = model?.taskTree ?? [];
		const latestIndex = latestCompletedNodeIndex(tree);
		const latestAt = latestIndex >= 0 ? tree[latestIndex]!.completedAt : undefined;
		const compactRows = compactRowBudget(width, dash.maxTaskRows, model?.currentTask?.depth);
		const expandedRows = this.expandedRows ?? expandedTaskViewportRows(width);
		const anchor = [model?.goalId, model?.currentTask?.id, latestAt, compactRows, expandedRows].join("|");
		if (anchor === this.lastAnchor) return;
		this.lastAnchor = anchor;
		if (!model || tree.length === 0) {
			this.compactOffset = 0;
			this.expandedOffset = 0;
			return;
		}
		this.compactOffset = anchoredScrollOffset(compactTaskList(tree, dash.hideCompleted), compactRows);
		this.expandedOffset = anchoredScrollOffset(tree, expandedRows);
	}

	/**
	 * Scroll the compact list. Consumed (true) only when the list overflows its
	 * viewport, so the key is never swallowed for a short list.
	 */
	scrollCompact(key: ScrollKey, model: GoalDashboardModel | null, width: number, dash: GoalDashboardSettings = {}): boolean {
		const list = compactTaskList(model?.taskTree ?? [], dash.hideCompleted);
		const rows = compactRowBudget(width, dash.maxTaskRows, model?.currentTask?.depth);
		if (list.length <= rows) return false;
		this.compactOffset = scrollBy(key, this.compactOffset, list.length, rows);
		return true;
	}

	/**
	 * Scroll the expanded tree. The expanded dashboard is modal, so a key is
	 * consumed whenever there are tasks: "held" means consumed with nothing to
	 * scroll (everything fits), "ignored" means an empty tree.
	 */
	scrollExpanded(key: ScrollKey, model: GoalDashboardModel | null, width: number): "ignored" | "held" | "scrolled" {
		const list = model?.taskTree ?? [];
		if (list.length === 0) return "ignored";
		const rows = this.expandedRows ?? expandedTaskViewportRows(width);
		if (maxScrollOffset(list.length, rows) <= 0) return "held";
		this.expandedOffset = scrollBy(key, this.expandedOffset, list.length, rows);
		return "scrolled";
	}
}
