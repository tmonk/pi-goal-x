/**
 * Unified dashboard renderer.
 *
 * Renders the shared dashboard view model (goal-dashboard-model.ts) as the
 * compact above-editor widget, the expanded full dashboard (which replaces the
 * task overlay), and the unfocused panel. Pure presentation: all data comes
 * from the model, all line fitting comes from dashboard-box.ts, and no line is
 * ever wider than the requested terminal width.
 *
 * Both dashboards are a list of small section renderers that share one
 * signature, `(ctx) => string[]`, and are joined in order.
 *
 * Layout modes: wide >=100, medium 70-99, narrow 50-69, minimal <50.
 */

import type { Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { wrapTextWithAnsi } from "./text-cache.ts";
import { t, tn } from "../i18n/index.ts";
import { bindingKeys, uiCommandHint, type GoalCommands, type GoalKeybinding } from "../goal-controls.ts";
import type { GoalActivityItem } from "../goal-activity.ts";
import { DEFAULT_GOAL_KEYBINDINGS, formatGoalKeybinding, type DashboardRowKey, type GoalDashboardKeybindings, type GoalDashboardSettings } from "../settings/schema.ts";
import {
	accent,
	Box,
	dim,
	fit,
	layoutMode,
	muted,
	pill,
	progressBar,
	specFor,
	success,
	type LayoutMode,
	type LayoutSpec,
	type RenderColor,
} from "./dashboard-box.ts";
import { formatBudget, formatTaskTime } from "./dashboard-format.ts";
import { lookOf, lookTheme } from "./dashboard-look.ts";
import type { DashboardStatusCode, DashboardTaskNode, GoalDashboardModel } from "./goal-dashboard-model.ts";
import { anchoredScrollOffset, compactRowBudget, compactTaskList, deriveTaskListViewport, expandedTaskViewportRows, type TaskListViewport } from "./task-viewport.ts";

export { clampLinesToWidth } from "./dashboard-box.ts";
export { renderAuditorDashboard, renderAuditResultCard } from "./goal-audit-renderer.ts";

// ── shared pieces ───────────────────────────────────────────────────────────

const STATUS_COLOR: Record<DashboardStatusCode, RenderColor> = {
	running: "accent",
	idle: "muted",
	paused: "muted",
	blocked: "error",
	budget_limited: "mdHeading",
	complete: "success",
};

/** The panel edge and the status pill share one colour per state. */
const EDGE_COLOR: Record<DashboardStatusCode, RenderColor> = {
	running: "success",
	idle: "muted",
	paused: "mdHeading",
	blocked: "error",
	budget_limited: "mdHeading",
	complete: "success",
};

/**
 * Status row: a solid pill with the state, then the time and tokens used and,
 * when other goals are open, how many. A finished goal says so instead.
 */
function statusRow(theme: Theme, model: GoalDashboardModel): string {
	if (model.status.code === "complete") return `${success(theme, lookOf(theme).markers.done)} ${success(theme, t("All required work is complete."))}`;
	const label = pill(theme, EDGE_COLOR[model.status.code], model.status.footerLabel.toLocaleUpperCase());
	const open = model.otherOpenGoals > 0 ? t("(+{count} open)", { count: model.otherOpenGoals }) : "";
	const usage = model.usage.footerBits.replace(" ", " · ");
	const rest = [model.idlePacing ?? usage, open].filter(Boolean).join("  ");
	return rest ? `${label}  ${muted(theme, rest)}` : label;
}

/** The `↑ N more tasks` row above a task window. */
function moreAboveText(hidden: number): string {
	return tn(hidden, { one: "↑ {n} more task", other: "↑ {n} more tasks" });
}

/** The `… +N more tasks` row below a task window. */
function moreBelowText(hidden: number): string {
	return tn(hidden, { one: "… +{n} more task", other: "… +{n} more tasks" });
}

/** Whether the current task is one of this row's subtasks (the rows are in tree order). */
function holdsCurrent(nodes: readonly DashboardTaskNode[], index: number): boolean {
	for (let i = index + 1; i < nodes.length && nodes[i]!.depth > nodes[index]!.depth; i++) if (nodes[i]!.isCurrent) return true;
	return false;
}

function taskMarker(theme: Theme, node: DashboardTaskNode, parentOfCurrent: boolean): { symbol: string; color: RenderColor } {
	const marks = lookOf(theme).markers;
	if (node.isCurrent) return { symbol: marks.current, color: "accent" };
	if (parentOfCurrent) return { symbol: marks.current, color: "muted" };
	if (node.status === "complete") return { symbol: marks.done, color: "success" };
	if (node.status === "skipped") return { symbol: marks.skipped, color: "muted" };
	return { symbol: marks.pending, color: "dim" };
}

/**
 * Task rows with aligned columns: marker, id, title, and the time each task
 * took at the right edge. Finished and skipped tasks fade, pending ones are
 * quiet, and the current task is bright on a highlighted band. `indent` is
 * how many levels deep the row sits (the expanded tree).
 */
function renderTaskRows(box: Box, nodes: readonly DashboardTaskNode[], showTimes: boolean): string[] {
	const theme = box.theme;
	const idWidth = nodes.length === 0 ? 0 : Math.min(10, Math.max(...nodes.map((node) => node.id.length + 2 * Math.min(node.depth, 6))));
	const times = nodes.map((node) => (showTimes && lookOf(theme).times && node.seconds !== undefined ? formatTaskTime(node.seconds) : ""));
	const timeWidth = Math.max(0, ...times.map((time) => time.length));
	return nodes.map((node, index) => {
		const marker = taskMarker(theme, node, holdsCurrent(nodes, index));
		const faded = !node.isCurrent && (node.status === "complete" || node.status === "skipped");
		const tone = (value: string): string => (node.isCurrent ? theme.fg("text", value) : faded ? dim(theme, value) : muted(theme, value));
		const indent = "  ".repeat(Math.min(node.depth, 6));
		const id = `${indent}${fit(node.id, 10)}`;
		// The subtask count rides after the title, muted, so a parent shows its progress.
		const subtasks = node.totalSubtasks > 0 ? muted(theme, ` ▸ ${node.completedSubtasks}/${node.totalSubtasks}`) : "";
		const left = `${theme.fg(marker.color, marker.symbol)} ${tone(id.padEnd(idWidth))}  ${tone(node.title)}${subtasks}`;
		const time = times[index]!;
		const text = box.spread(left, time ? dim(theme, time.padStart(timeWidth)) : "");
		return node.isCurrent ? box.band(text) : box.line(text);
	});
}

function activityMarker(theme: Theme, item: GoalActivityItem): { symbol: string; color: RenderColor } {
	const marks = lookOf(theme).markers;
	if (item.marker === "done") return { symbol: marks.done, color: "success" };
	if (item.marker === "current") return { symbol: marks.current, color: "accent" };
	if (item.marker === "skipped") return { symbol: marks.skipped, color: "mdHeading" };
	return { symbol: marks.pending, color: "muted" };
}

// ── section plumbing ────────────────────────────────────────────────────────

interface SectionContext<Opts> {
	model: GoalDashboardModel;
	theme: Theme;
	box: Box;
	mode: LayoutMode;
	spec: LayoutSpec;
	opts: Opts;
	/** The user's look settings; empty when nothing is customised. */
	dash: GoalDashboardSettings;
}

/** One block of dashboard rows. Returns nothing (an empty list) when it does not apply. */
type Section<Ctx> = (ctx: Ctx) => string[];

/** A section and the `dashboard.rows` key that switches it off (null = always shown). */
type KeyedSection<Ctx> = readonly [DashboardRowKey | null, Section<Ctx>];

function runSections<Ctx extends { dash: GoalDashboardSettings; box: Box }>(ctx: Ctx, sections: Array<KeyedSection<Ctx>>): string[] {
	const { box } = ctx;
	const lines = sections.flatMap(([key, section]) => (key && ctx.dash.rows?.[key] === false ? [] : section(ctx)));
	// A borderless footer with nothing to say is an empty string, not a row; so are spacing rows when spacing is off.
	if (!box.borders || !lookOf(box.theme).spacing) return [...box.top(), ...lines.filter((line) => line !== ""), ...box.bottom()];
	// Spacing rows never stack, and never open or close the panel.
	const blank = box.blank();
	const body = lines.filter((line, index) => line !== blank || (index > 0 && index < lines.length - 1 && lines[index - 1] !== blank));
	return [...box.top(), ...body, ...box.bottom()];
}

interface DashboardLook {
	/** The user's look settings (borders, rows, task limits). */
	dashboard?: GoalDashboardSettings;
}

function makeContext<Opts extends DashboardLook>(model: GoalDashboardModel, theme: Theme, width: number, opts: Opts): SectionContext<Opts> {
	const dash = opts.dashboard ?? {};
	const drawn = lookTheme(theme, dash);
	const box = new Box(drawn, width, dash.borders !== false, EDGE_COLOR[model.status.code]);
	const mode = layoutMode(box.width);
	return { model, theme: drawn, box, mode, spec: specFor(mode), opts, dash };
}

function titleHeader({ box, theme, model }: SectionContext<unknown>): string[] {
	return [box.header(`${theme.bold ? theme.bold(theme.fg("text", "pi-goal-x")) : theme.fg("text", "pi-goal-x")} ${dim(theme, "·")} ${muted(theme, model.title)}`)];
}

/** An empty row for breathing room, only where there is space for it. */
function spacer({ box, mode }: SectionContext<unknown>): string[] {
	return mode === "wide" || mode === "medium" ? [box.blank()] : [];
}

function verificationSection({ box, model }: SectionContext<unknown>): string[] {
	if (!model.goalVerificationContract) return [];
	return [box.blank(), box.rule(t("Verification")), ...box.wrapped("", model.goalVerificationContract)];
}

// ── compact dashboard ───────────────────────────────────────────────────────

interface CompactOptions extends DashboardLook {
	commands?: GoalCommands;
	footerHint?: string;
	scrollOffset?: number;
	keybindings?: GoalDashboardKeybindings;
	auditorKey?: GoalKeybinding;
}

interface CompactContext extends SectionContext<CompactOptions> {
	/** Top-level tasks, the only ones the compact list shows. */
	topLevel: DashboardTaskNode[];
	/** Row budget of the compact task window at this width. */
	taskRows: number;
}

function compactStatus({ box, theme, model }: CompactContext): string[] {
	return [box.line(statusRow(theme, model))];
}

function compactScheduling({ box, theme, model }: CompactContext): string[] {
	return (model.scheduling ?? []).filter((row) => row !== model.idlePacing).map((row) => box.line(muted(theme, fit(row, box.inner))));
}

/** Budget fuel gauge: amber until the budget is exhausted, then soft red. */
function compactBudget({ box, theme, model }: CompactContext): string[] {
	if (!model.budget) return [];
	const fuel: RenderColor = model.budget.used >= model.budget.total ? "error" : "mdHeading";
	return [box.line(`${theme.fg(fuel, "⛽")} ${muted(theme, t("Budget"))} ${theme.fg(fuel, formatBudget(model.budget.used, model.budget.total))}`)];
}

/** The window of top-level tasks the compact list shows. */
function compactViewport({ topLevel, taskRows, opts }: CompactContext): TaskListViewport {
	return deriveTaskListViewport(topLevel.length, taskRows, opts.scrollOffset ?? anchoredScrollOffset(topLevel, taskRows));
}

/**
 * The task list: a window over the top-level tasks with `↑ N more` and
 * `… +N more` rows, so the panel height stays bounded. maxTaskRows 0 drops the list.
 */
function compactTasks(ctx: CompactContext): string[] {
	const { box, theme, model, mode, topLevel, taskRows } = ctx;
	if (model.taskTree.length === 0 || taskRows === 0) return [];
	const viewport = compactViewport(ctx);
	const rows: string[] = [];
	if (viewport.hiddenAbove > 0) rows.push(box.line(dim(theme, moreAboveText(viewport.hiddenAbove))));
	rows.push(...renderTaskRows(box, topLevel.slice(viewport.offset, viewport.offset + viewport.rows), mode !== "minimal"));
	if (viewport.hiddenBelow > 0) rows.push(box.line(dim(theme, moreBelowText(viewport.hiddenBelow))));
	return rows;
}

/** All top-level tasks done and no current task. */
function compactAllTasksDone({ box, theme, model }: CompactContext): string[] {
	if (model.currentTask || !model.taskProgress || model.taskProgress.completed !== model.taskProgress.total || model.status.code === "complete") return [];
	return [box.line(accent(theme, t("All tasks complete")))];
}

/**
 * The current task, above the list, when the list does not show it: a subtask,
 * a task scrolled out of the window, or a list that is switched off. A visible
 * current task already has its highlighted row in the list.
 */
function compactCurrentTask(ctx: CompactContext): string[] {
	const { box, theme, model, topLevel, taskRows } = ctx;
	const current = model.currentTask;
	if (!current) return [];
	if (taskRows > 0 && model.taskTree.length > 0) {
		const viewport = compactViewport(ctx);
		if (topLevel.slice(viewport.offset, viewport.offset + viewport.rows).some((node) => node.id === current.id)) return [];
	}
	return [box.band(`${accent(theme, lookOf(theme).markers.current)} ${theme.fg("text", current.id)}  ${theme.fg("text", fit(current.title, Math.max(4, box.inner - visibleWidth(current.id) - 4)))}`)];
}

/** Goal-level verification: the contract squeezed onto one truncated line. */
function compactVerification({ box, theme, model, mode }: CompactContext): string[] {
	if (!model.goalVerificationContract || mode === "minimal") return [];
	const verify = t("Verify");
	return [box.line(`${dim(theme, verify)}  ${muted(theme, fit(model.goalVerificationContract.replace(/\s+/g, " "), box.inner - visibleWidth(verify) - 2))}`)];
}

/** Why the goal is blocked or paused, what to do about it, and how to carry on. The reason is in colour, with no labels. */
function stopDetails(box: Box, model: GoalDashboardModel, commands: GoalCommands | undefined, showAction: boolean, maxLines: number): string[] {
	const { status } = model;
	if (status.code !== "blocked" && status.code !== "paused") return [];
	const { theme } = box;
	const wrap = (value: string): string[] => {
		const rows = wrapTextWithAnsi(value.replace(/\s+/g, " ").trim(), Math.max(8, box.inner));
		return rows.length <= maxLines ? rows : [...rows.slice(0, maxLines - 1), fit(`${rows[maxLines - 1]}…`, box.inner)];
	};
	const lines: string[] = [];
	if (status.reason) lines.push(...wrap(status.reason).map((row) => theme.fg(status.code === "blocked" ? "error" : "muted", row)));
	if (status.code === "blocked" && showAction && status.suggestedAction) lines.push(...wrap(status.suggestedAction).map((row) => muted(theme, row)));
	lines.push(dim(theme, t("{command} to continue.", { command: uiCommandHint("goal-resume", commands) })));
	return [box.blank(), ...lines.map((line) => box.line(line))];
}

function compactStopDetails({ box, model, spec, opts }: CompactContext): string[] {
	return stopDetails(box, model, opts.commands, spec.showPauseAction, 3);
}

/**
 * Last row: the task bar and count on the left, key hints on the right, the
 * auditor dot at the end (green when the focused goal's independent auditor is
 * on, gray when off). When the width is tight the hints shrink and then go,
 * so the bar and count always survive.
 */
function compactFooter({ box, theme, model, mode, topLevel, taskRows, spec, opts }: CompactContext): string[] {
	const keybindings = opts.keybindings ?? DEFAULT_GOAL_KEYBINDINGS.dashboard;
	const roomy = mode === "wide" || mode === "medium";
	const toggleShortcut = formatGoalKeybinding(keybindings.toggleExpand);
	const scrollShortcut = `${formatGoalKeybinding(keybindings.scrollUp)}/${formatGoalKeybinding(keybindings.scrollDown)}`;
	const defaults = DEFAULT_GOAL_KEYBINDINGS.dashboard;
	const usesDefaultScrollKeys = keybindings.scrollUp === defaults.scrollUp && keybindings.scrollDown === defaults.scrollDown;
	const scrollHint = usesDefaultScrollKeys ? (mode === "minimal" ? "↑↓" : "Ctrl+Shift+↑↓") : scrollShortcut;
	const expandHint = !bindingKeys(keybindings.toggleExpand).length ? "" : roomy && model.taskTree.length > 0 ? t("{key}: expand tasks", { key: toggleShortcut }) : t("{key}: expand", { key: toggleShortcut });
	const listOverflows = taskRows > 0 && topLevel.length > taskRows;
	const hint = opts.footerHint
		?? (listOverflows ? (roomy ? t("{key}: expand · {scroll}: scroll", { key: toggleShortcut, scroll: scrollHint }) : t("{scroll}: scroll", { scroll: scrollHint })) : expandHint);
	const auditorDot = model.auditorEnabled ? success(theme, "●") : muted(theme, "●");
	const auditorKey = opts.auditorKey ?? "ctrl+shift+a";
	const auditorText = bindingKeys(auditorKey).length ? t("{key}: toggle auditor", { key: formatGoalKeybinding(auditorKey) }) : "";

	const progress = model.taskProgress;
	let left = "";
	let leftPlain = "";
	if (progress) {
		const count = mode === "minimal" ? `${progress.completed}/${progress.total}` : t("{done} of {total}", { done: progress.completed, total: progress.total });
		left = `${progressBar(theme, progress.percentage, spec.barWidth)}  ${muted(theme, count)}`;
		leftPlain = left;
		const current = model.currentTask;
		if (current && current.totalSubtasks > 0 && roomy) left += muted(theme, ` · ${t("Sub")} ${current.completedSubtasks}/${current.totalSubtasks}`);
	}
	// The richest right side that still fits next to the bar; the dot is always kept.
	const candidates = [
		[hint, auditorText].filter(Boolean).join(" · "),
		hint,
		expandHint,
		"",
	].filter((text, index, all) => all.indexOf(text) === index);
	const gap = left ? 3 : 0;
	// The sub-task count is the first thing to go when the hints need the room.
	const lefts = left === leftPlain ? [left] : [left, leftPlain];
	for (const text of candidates) {
		const right = text ? `${dim(theme, text)} ${auditorDot}` : auditorDot;
		for (const candidate of lefts) {
			if (visibleWidth(candidate) + gap + visibleWidth(right) <= box.inner) return [box.line(box.spread(candidate, right))];
		}
	}
	return [box.line(box.spread(leftPlain || left, auditorDot))];
}

const COMPACT_SECTIONS: Array<KeyedSection<CompactContext>> = [
	[null, titleHeader],
	[null, spacer],
	["status", compactStatus],
	["scheduling", compactScheduling],
	["budget", compactBudget],
	[null, spacer],
	["current", compactCurrentTask],
	["tasks", compactTasks],
	["tasks", compactAllTasksDone],
	["verify", compactVerification],
	["stop", compactStopDetails],
	["footer", spacer],
	["footer", compactFooter],
];

/**
 * Persistent summary above the editor while a goal is focused. Compact, with a
 * footer hint for the expand shortcut.
 */
export function renderCompactDashboard(
	model: GoalDashboardModel,
	theme: Theme,
	width: number,
	opts: CompactOptions = {},
): string[] {
	const base = makeContext(model, theme, width, opts);
	const { hideCompleted, maxTaskRows } = base.dash;
	const ctx: CompactContext = {
		...base,
		topLevel: compactTaskList(model.taskTree, hideCompleted),
		taskRows: compactRowBudget(base.box.width, maxTaskRows, model.currentTask?.depth),
	};
	return runSections(ctx, COMPACT_SECTIONS);
}

// ── one-line dashboard ──────────────────────────────────────────────────────

/**
 * `goal: running 3/10 ▸ lane-goalx · 33m 22.8K`: status, task count, current
 * task and usage on one row, for small terminals. Open goals and a blocker or
 * pause reason are not shown; /goal-status has them.
 */
export function renderLineDashboard(model: GoalDashboardModel, theme: Theme, width: number): string[] {
	if (model.status.code === "complete") return [fit(`${success(theme, lookOf(theme).markers.done)} ${success(theme, t("All required work is complete."))}`, width)];
	const progress = model.taskProgress;
	const count = progress ? ` ${progress.completed}/${progress.total}` : "";
	const current = model.currentTask ? ` ${accent(theme, `▸ ${model.currentTask.id}`)}` : "";
	const usage = model.usage.footerBits ? muted(theme, ` · ${model.usage.footerBits}`) : "";
	const head = theme.fg(STATUS_COLOR[model.status.code], t("goal: {status}", { status: model.status.footerLabel }));
	return [fit(`${head}${muted(theme, count)}${current}${usage}`, width)];
}

// ── expanded dashboard ──────────────────────────────────────────────────────

interface ExpandedOptions extends DashboardLook {
	scrollOffset?: number;
	rows?: number;
	commands?: GoalCommands;
	/** Drop the current-task and activity blocks, for a short terminal. */
	brief?: boolean;
	keybindings?: GoalDashboardKeybindings;
}

type ExpandedContext = SectionContext<ExpandedOptions>;

/** Status row, scheduling rows, file path and budget, in that order. */
function expandedSummary({ box, theme, model, spec }: ExpandedContext): string[] {
	const lines = [box.blank(), box.line(statusRow(theme, model))];
	for (const row of model.scheduling ?? []) lines.push(box.line(muted(theme, fit(row, box.inner))));
	if (spec.showPath && model.filePath) lines.push(box.line(dim(theme, t("File: {path}", { path: model.filePath }))));
	if (model.budget) {
		lines.push(box.line(`${theme.fg("mdHeading", "⛽")} ${muted(theme, t("Budget {value}", { value: formatBudget(model.budget.used, model.budget.total) }))}`));
	}
	return lines;
}

function expandedStop({ box, model, opts }: ExpandedContext): string[] {
	return stopDetails(box, model, opts.commands, true, 6);
}

function expandedProgress({ box, theme, model, spec }: ExpandedContext): string[] {
	const progress = model.taskProgress;
	if (!progress) return [];
	const bar = progressBar(theme, progress.percentage, Math.max(10, spec.barWidth + 8));
	return [
		box.blank(),
		box.rule(t("Progress")),
		box.line(`${bar} ${muted(theme, t("{done}/{total} tasks · {percent}%", { done: progress.completed, total: progress.total, percent: progress.percentage }))}`),
	];
}

/**
 * A window over the recursive task tree. With no explicit rows the whole tree
 * is shown; with a row budget the panel stays bounded and the arrow keys move
 * the window.
 */
function expandedTasks({ box, theme, model, opts, mode }: ExpandedContext): string[] {
	if (model.taskTree.length === 0) return [];
	const totalRows = model.taskTree.length;
	const rows = opts.rows ?? totalRows;
	const offset = opts.scrollOffset ?? anchoredScrollOffset(model.taskTree, rows);
	const viewport = deriveTaskListViewport(totalRows, rows, offset);
	const lines = [box.blank(), box.rule(t("Tasks"))];
	if (viewport.hiddenAbove > 0) lines.push(box.line(dim(theme, moreAboveText(viewport.hiddenAbove))));
	lines.push(...renderTaskRows(box, model.taskTree.slice(viewport.offset, viewport.offset + viewport.rows), mode !== "minimal"));
	if (viewport.hiddenBelow > 0) lines.push(box.line(dim(theme, moreBelowText(viewport.hiddenBelow))));
	return lines;
}

/** Only when there is more to say than the highlighted row in the tree already does. */
function expandedCurrentTask({ model, theme, box, spec, opts }: ExpandedContext): string[] {
	const current = model.currentTask;
	return current && !opts.brief && (current.verificationContract || current.evidence || current.inferred) ? [box.blank(), ...renderCurrentTaskBlock(model, theme, box.width, spec.barWidth, box.borders, box.edge)] : [];
}

function expandedActivity({ model, theme, box, opts }: ExpandedContext): string[] {
	return !opts.brief && model.recentActivity.length > 0 ? [box.blank(), ...renderActivityBlock(model.recentActivity, theme, box.width, box.borders, box.edge)] : [];
}

function expandedFooter({ box, model, opts }: ExpandedContext): string[] {
	const keys = { ...DEFAULT_GOAL_KEYBINDINGS.dashboard, ...opts.keybindings };
	const scrollKeys = [keys.scrollUp, keys.scrollDown].flatMap(bindingKeys);
	const overflows = opts.rows !== undefined && model.taskTree.length > opts.rows;
	const arrows = keys.scrollUp === DEFAULT_GOAL_KEYBINDINGS.dashboard.scrollUp && keys.scrollDown === DEFAULT_GOAL_KEYBINDINGS.dashboard.scrollDown;
	const scroll = overflows && scrollKeys.length ? t("{scroll}: scroll", { scroll: arrows ? "↑↓" : scrollKeys.map(formatGoalKeybinding).join("/") }) : "";
	const closeKeys = [opts.keybindings?.collapse ?? "escape", opts.keybindings?.toggleExpand ?? DEFAULT_GOAL_KEYBINDINGS.dashboard.toggleExpand].flatMap(bindingKeys);
	const close = closeKeys.length ? t("{keys}: collapse", { keys: closeKeys.map(formatGoalKeybinding).join("/") }) : "";
	return [box.blank(), box.footer([scroll, close].filter(Boolean).join(" · "))];
}

const EXPANDED_SECTIONS: Array<KeyedSection<ExpandedContext>> = [
	[null, titleHeader],
	["status", expandedSummary],
	["stop", expandedStop],
	["tasks", expandedProgress],
	["tasks", expandedTasks],
	["current", expandedCurrentTask],
	["verify", verificationSection],
	[null, expandedActivity],
	["footer", expandedFooter],
];

/**
 * The full dashboard: header, status, progress, a window over the task tree,
 * current-task details, verification and recent activity. Replaces the
 * separate task overlay. The task window defaults to the whole tree; pass
 * `rows` (and optionally `scrollOffset`) to bound it for scrolling, in which
 * case the default offset anchors to the most recently completed task.
 */
export function renderExpandedDashboard(
	model: GoalDashboardModel,
	theme: Theme,
	width: number,
	opts: ExpandedOptions = {},
): string[] {
	return runSections(makeContext(model, theme, width, opts), EXPANDED_SECTIONS);
}

/**
 * How much of the expanded dashboard fits in `maxLines`: shrink the task
 * window first, then drop the extra blocks, so the current task and the footer
 * stay on screen in a short terminal.
 */
export function fitExpandedDashboard(model: GoalDashboardModel, theme: Theme, width: number, opts: ExpandedOptions, maxLines: number): { rows: number; brief: boolean } {
	let rows = expandedTaskViewportRows(width);
	let brief = false;
	for (;;) {
		const over = renderExpandedDashboard(model, theme, width, { ...opts, scrollOffset: undefined, rows, brief }).length - maxLines;
		if (over <= 0) break;
		if (rows > 5) rows = Math.max(5, rows - over);
		else if (!brief) brief = true;
		else if (rows > 1) rows--;
		else break;
	}
	return { rows, brief };
}

// ── blocks shared with /goal-status ─────────────────────────────────────────

/**
 * The current-task detail block: title, subtask progress, contract, evidence,
 * and the inferred-focus note. Shared by the expanded dashboard and the
 * standard /goal-status output.
 */
export function renderCurrentTaskBlock(
	model: GoalDashboardModel,
	theme: Theme,
	width: number,
	barWidth = 16,
	borders = true,
	edge: RenderColor = "muted",
): string[] {
	const box = new Box(theme, width, borders, edge);
	const current = model.currentTask!;
	const lines = [
		box.rule(t("Current task")),
		box.band(`${accent(theme, lookOf(theme).markers.current)} ${theme.fg("text", current.id)}  ${theme.fg("text", fit(current.title, Math.max(4, box.inner - visibleWidth(current.id) - 4)))}`),
	];
	if (current.totalSubtasks > 0) {
		const bar = progressBar(theme, current.subtaskPercentage, Math.max(8, barWidth));
		lines.push(box.line(`${muted(theme, t("Subtasks"))} ${bar} ${current.completedSubtasks}/${current.totalSubtasks} · ${current.subtaskPercentage}%`));
	}
	if (current.verificationContract) lines.push(...box.wrapped(t("Contract"), current.verificationContract));
	if (current.evidence) lines.push(...box.wrapped(t("Evidence"), current.evidence));
	if (current.inferred) lines.push(box.line(dim(theme, t("Inferred from the first pending task — no persisted current task."))));
	return lines;
}

/** The recent-activity block, shared by the expanded dashboard and /goal-status. */
export function renderActivityBlock(items: GoalActivityItem[], theme: Theme, width: number, borders = true, edge: RenderColor = "muted"): string[] {
	const box = new Box(theme, width, borders, edge);
	const lines = [box.rule(t("Recent activity"))];
	for (const item of items) {
		const marker = activityMarker(theme, item);
		lines.push(box.line(`${theme.fg(marker.color, marker.symbol)} ${fit(item.text, box.inner - 4)}`));
	}
	return lines;
}

// ── unfocused panel ─────────────────────────────────────────────────────────

/**
 * Shown when open goals exist but none is focused. The widget's no-goal branch
 * renders nothing.
 */
export function renderUnfocusedDashboard(openGoalCount: number, theme: Theme, width: number, commands?: GoalCommands): string[] {
	const box = new Box(theme, width);
	const goals = tn(openGoalCount, { one: "{n} open goal is available.", other: "{n} open goals are available." });
	return [
		box.header(`${theme.fg("text", "pi-goal-x")} ${dim(theme, "·")} ${muted(theme, t("Goal focus required"))}`),
		box.line(muted(theme, goals)),
		box.line(muted(theme, t("Run {command} to choose the goal for this session.", { command: uiCommandHint("goal-focus", commands) }))),
	];
}
