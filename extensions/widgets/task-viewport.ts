/**
 * Task-list viewport and scroll maths.
 *
 * The task list is a window over the rendered rows. Pure functions only: the
 * widget owns the mutable offset (task-scroll.ts) and the renderer owns the
 * box drawing. Anchoring means the default viewport is positioned so the most
 * recently completed task is visible, "scrolled down" to recent work instead
 * of always showing the earliest tasks.
 */

/** The part of a task row the scroll maths needs. */
interface ScrollNode {
	status: string;
	completedAt?: string;
	depth?: number;
	isCurrent?: boolean;
}

/**
 * Index of the most recently completed node: the node with status
 * "complete" and the greatest completedAt; ties resolve to the LAST such
 * node in plan order. Returns -1 when nothing qualifies (e.g. legacy tasks
 * without a completion timestamp), in which case the viewport stays at the
 * top.
 */
export function latestCompletedNodeIndex(nodes: readonly ScrollNode[]): number {
	let bestIndex = -1;
	let bestAt = "";
	for (let i = 0; i < nodes.length; i++) {
		const node = nodes[i]!;
		if (node.status !== "complete" || !node.completedAt) continue;
		// `>=` keeps the LAST node among equal timestamps (most recent plan
		// position), matching how a viewer reads "most recently done".
		if (bestIndex === -1 || node.completedAt >= bestAt) {
			bestIndex = i;
			bestAt = node.completedAt;
		}
	}
	return bestIndex;
}

/** Highest valid scroll offset for a list of totalRows shown in rows rows. */
export function maxScrollOffset(totalRows: number, rows: number): number {
	return Math.max(0, totalRows - rows);
}

/** Clamp an offset into [0, maxScrollOffset]. */
export function clampScrollOffset(offset: number, totalRows: number, rows: number): number {
	return Math.min(Math.max(0, Math.floor(offset)), maxScrollOffset(totalRows, rows));
}

/**
 * Default viewport offset. The current task sits in the middle, so the view
 * shows what was just done and what comes next. Without a current task the
 * most recently completed one is the LAST visible row, and with neither the
 * viewport starts at the top.
 */
export function anchoredScrollOffset(nodes: readonly ScrollNode[], rows: number): number {
	if (rows <= 0) return 0;
	const current = nodes.findIndex((node) => node.isCurrent);
	if (current >= 0) return clampScrollOffset(current - Math.floor((rows - 1) / 2), nodes.length, rows);
	const anchor = latestCompletedNodeIndex(nodes);
	if (anchor < 0) return 0;
	return clampScrollOffset(anchor - (rows - 1), nodes.length, rows);
}

/**
 * Task-row budget for the compact viewport by terminal width (wide >=100,
 * medium 70-99, narrow 50-69, minimal <50). The expanded view uses
 * expandedTaskViewportRows.
 */
export function compactTaskViewportRows(width: number): number {
	if (width >= 100) return 5;
	if (width >= 70) return 4;
	if (width >= 50) return 3;
	return 2;
}

/**
 * The nodes the compact list shows: top-level tasks, plus the path down to the
 * current subtask so it appears where it belongs. `hideCompleted` drops
 * finished top-level tasks (the current task stays).
 */
export function compactTaskList<N extends { depth: number; isCurrent: boolean; status: string }>(nodes: readonly N[], hideCompleted?: boolean): N[] {
	// Walk up from the current task to collect its ancestors.
	const path = new Set<N>();
	const current = nodes.findIndex((node) => node.isCurrent);
	for (let i = current, depth = nodes[current]?.depth ?? 0; i >= 0 && depth >= 0; i--) {
		if (nodes[i]!.depth === depth) { path.add(nodes[i]!); depth--; }
	}
	return nodes.filter((node) => path.has(node) || (node.depth === 0 && !(hideCompleted && (node.status === "complete" || node.status === "skipped"))));
}

/** Rows the compact list may use: the user's `maxTaskRows`, else the width-based budget plus the rows that lead down to a current subtask. */
export function compactRowBudget(width: number, maxTaskRows?: number, currentDepth = 0): number {
	return maxTaskRows ?? compactTaskViewportRows(width) + currentDepth;
}

/**
 * Task-row budget for the expanded dashboard's task-tree window by terminal
 * width. Keeps the expanded panel bounded and scrollable; callers that want
 * the full tree pass rows = totalRows.
 */
export function expandedTaskViewportRows(width: number): number {
	if (width >= 100) return 20;
	if (width >= 70) return 16;
	if (width >= 50) return 12;
	return 8;
}

/** PgUp/PgDn step: one viewport (a page) of rows. */
export function taskViewportPageSize(rows: number): number {
	return Math.max(1, Math.floor(rows));
}

export interface TaskListViewport {
	totalRows: number;
	rows: number;
	offset: number;
	maxOffset: number;
	/** Rows hidden above the window (offset > 0). */
	hiddenAbove: number;
	/** Rows hidden below the window (offset + rows < total). */
	hiddenBelow: number;
}

/**
 * Derive the viewport window for a list of totalRows given a clamped offset
 * and row budget. The renderer uses hiddenAbove/hiddenBelow to draw the
 * `↑ N more` / `… +N more` indicator rows.
 */
export function deriveTaskListViewport(totalRows: number, rows: number, offset: number): TaskListViewport {
	const safeRows = Math.max(0, Math.floor(rows));
	const clamped = clampScrollOffset(offset, totalRows, safeRows);
	const maxOffset = maxScrollOffset(totalRows, safeRows);
	const visible = Math.min(safeRows, Math.max(0, totalRows - clamped));
	return {
		totalRows,
		rows: safeRows,
		offset: clamped,
		maxOffset,
		hiddenAbove: clamped,
		hiddenBelow: Math.max(0, totalRows - (clamped + visible)),
	};
}
