/**
 * Plain-text formatting for dashboard numbers: durations, token counts,
 * percentages and the budget summary. No TUI imports.
 */

import { formatDuration } from "../goal-display.ts";

/** Whole-number percentage of `done` out of `total`, clamped to 0-100. */
export function percentageOf(done: number, total: number): number {
	if (total <= 0) return 0;
	return Math.min(100, Math.max(0, Math.round((done / total) * 100)));
}

/** Compact elapsed duration, e.g. `12m47s` (shared formatter from goal-display). */
export function formatDashboardDuration(seconds: number): string {
	return formatDuration(seconds);
}

/** Audit header duration label from milliseconds. */
export function formatAuditElapsed(elapsedMs: number): string {
	return formatDuration(Math.floor(Math.max(0, elapsedMs) / 1000));
}

/**
 * Compact token count, e.g. `18.2K`, `2.5M`, `999`. Shared display label for
 * the dashboard header and budget rows.
 */
export function formatCompactTokens(value: number): string {
	const safe = Math.max(0, Math.floor(value));
	if (safe >= 1_000_000) return `${trimZero((safe / 1_000_000).toFixed(1))}M`;
	if (safe >= 1_000) return `${trimZero((safe / 1_000).toFixed(1))}K`;
	return String(safe);
}

function trimZero(value: string): string {
	return value.replace(/\.0$/, "");
}

/** Budget summary, e.g. `18.2K / 50K · 36%`. */
export function formatBudget(used: number, total: number): string {
	return `${formatCompactTokens(used)} / ${formatCompactTokens(total)} · ${percentageOf(used, total)}%`;
}

/**
 * Short per-task time for the task column: `12s`, `4m05s`, `1h02m`, `2d03h`.
 * At most six columns, whatever the length. Negative or non-numeric input is `0s`.
 */
export function formatTaskTime(seconds: number): string {
	const total = Number.isFinite(seconds) ? Math.max(0, Math.floor(seconds)) : 0;
	if (total < 60) return `${total}s`;
	if (total < 3600) return `${Math.floor(total / 60)}m${String(total % 60).padStart(2, "0")}s`;
	if (total < 86_400) return `${Math.floor(total / 3600)}h${String(Math.floor((total % 3600) / 60)).padStart(2, "0")}m`;
	const days = Math.floor(total / 86_400);
	return days > 99 ? "99d+" : `${days}d${String(Math.floor((total % 86_400) / 3600)).padStart(2, "0")}h`;
}
