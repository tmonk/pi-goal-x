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
import { t, tn } from "../i18n/index.ts";
import { bindingKeys, uiCommandHint, type GoalCommands, type GoalKeybinding } from "../goal-controls.ts";
import type { GoalActivityItem } from "../goal-activity.ts";
import { DEFAULT_GOAL_KEYBINDINGS, formatGoalKeybinding, type DashboardRowKey, type GoalDashboardKeybindings, type GoalDashboardSettings } from "../settings/schema.ts";
import {
	accent,
	amber,
	Box,
	dim,
	fit,
	frame,
	layoutMode,
	muted,
	progressBar,
	specFor,
	success,
	type LayoutMode,
	type LayoutSpec,
	type RenderColor,
} from "./dashboard-box.ts";
import { formatBudget } from "./dashboard-format.ts";
import type { DashboardStatusCode, DashboardTaskNode, GoalDashboardModel } from "./goal-dashboard-model.ts";
import { anchoredScrollOffset, compactRowBudget, compactTaskList, deriveTaskListViewport, type TaskListViewport } from "./task-viewport.ts";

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

/**
 * Widget status line, in step with the pi footer status:
 * `goal: <label> [<usage>] (+N open)`. No objective preview (the header title
 * shows it). The open-goals count appears only when other open goals exist.
 */
function statusLine(theme: Theme, model: GoalDashboardModel): string {
	const color = STATUS_COLOR[model.status.code];
	const usage = model.usage.footerBits ? ` [${model.usage.footerBits}]` : "";
	const open = model.otherOpenGoals > 0 ? ` ${t("(+{count} open)", { count: model.otherOpenGoals })}` : "";
	return `${theme.fg(color, t("goal: {status}", { status: model.status.footerLabel }))}${muted(theme, `${usage}${open}`)}`;
}

/** The `↑ N more tasks` row above a task window. */
function moreAboveText(hidden: number): string {
	return tn(hidden, { one: "↑ {n} more task", other: "↑ {n} more tasks" });
}

/** The `… +N more tasks` row below a task window. */
function moreBelowText(hidden: number): string {
	return tn(hidden, { one: "… +{n} more task", other: "… +{n} more tasks" });
}

/** Task rows: pending amber ·, complete green ✓, skipped gray ~, current teal ▸. */
function taskMarker(node: DashboardTaskNode): { symbol: string; color: RenderColor } {
	if (node.isCurrent) return { symbol: "▸", color: "accent" };
	if (node.status === "complete") return { symbol: "✓", color: "success" };
	if (node.status === "skipped") return { symbol: "~", color: "muted" };
	return { symbol: "·", color: "mdHeading" };
}

/** Marker, id and title of one task row; the id shares the marker colour and the current task is all accent. */
function coloredTaskParts(theme: Theme, node: DashboardTaskNode, id: string, title: string): { marker: string; id: string; title: string } {
	const marker = taskMarker(node);
	return {
		marker: theme.fg(marker.color, marker.symbol),
		id: node.isCurrent ? accent(theme, id) : theme.fg(marker.color, id),
		title: node.isCurrent ? accent(theme, title) : amber(theme, title),
	};
}

/** Expanded-tree row: indented by depth, with the contract mark after the title. */
function renderTaskRow(theme: Theme, node: DashboardTaskNode, indent: number, available: number): string {
	const marker = taskMarker(node);
	const indentText = "  ".repeat(indent);
	const prefix = `${indentText}${marker.symbol} ${node.id}  `;
	const contractMark = node.verificationContract ? dim(theme, " ☑") : "";
	const titleBudget = Math.max(4, available - visibleWidth(prefix) - visibleWidth(contractMark));
	const parts = coloredTaskParts(theme, node, node.id, fit(node.title, titleBudget));
	return `${indentText}${parts.marker} ${parts.id}  ${parts.title}${contractMark}`;
}

/**
 * Compact task rows: a window over the top-level tasks with an aligned id
 * column and `↑ N more` / `… +N more` rows, so the widget height stays bounded.
 */
function renderCompactTaskRows(theme: Theme, nodes: DashboardTaskNode[], viewport: TaskListViewport, available: number): string[] {
	const rows: string[] = [];
	if (viewport.hiddenAbove > 0) rows.push(muted(theme, moreAboveText(viewport.hiddenAbove)));
	const shown = nodes.slice(viewport.offset, viewport.offset + viewport.rows);
	const idWidth = shown.length === 0 ? 0 : Math.min(10, Math.max(...shown.map((node) => node.id.length)));
	for (const node of shown) {
		const contractMark = node.verificationContract ? dim(theme, " ☑") : "";
		// Direct-child done/total for tasks that have subtasks, muted so it
		// stays an annotation; the Tasks header carries the visual weight.
		const subtaskMark = node.totalSubtasks > 0 ? muted(theme, ` ▸ ${node.completedSubtasks}/${node.totalSubtasks}`) : "";
		const id = node.id.padEnd(idWidth);
		const prefix = `${taskMarker(node).symbol} ${id}  `;
		const titleBudget = Math.max(4, available - visibleWidth(prefix) - visibleWidth(contractMark) - visibleWidth(subtaskMark));
		const parts = coloredTaskParts(theme, node, id, fit(node.title, titleBudget));
		rows.push(`${parts.marker} ${parts.id}  ${parts.title}${contractMark}${subtaskMark}`);
	}
	if (viewport.hiddenBelow > 0) rows.push(muted(theme, moreBelowText(viewport.hiddenBelow)));
	return rows;
}

function activityMarker(item: GoalActivityItem): { symbol: string; color: RenderColor } {
	if (item.marker === "done") return { symbol: "✓", color: "success" };
	if (item.marker === "current") return { symbol: "▸", color: "accent" };
	if (item.marker === "skipped") return { symbol: "~", color: "mdHeading" };
	return { symbol: "·", color: "muted" };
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
	const lines = sections.flatMap(([key, section]) => (key && ctx.dash.rows?.[key] === false ? [] : section(ctx)));
	// A borderless footer with nothing to say is an empty string, not a row.
	return ctx.box.borders ? lines : lines.filter((line) => line !== "");
}

interface DashboardLook {
	/** The user's look settings (borders, rows, task limits). */
	dashboard?: GoalDashboardSettings;
}

function makeContext<Opts extends DashboardLook>(model: GoalDashboardModel, theme: Theme, width: number, opts: Opts): SectionContext<Opts> {
	const dash = opts.dashboard ?? {};
	const box = new Box(theme, width, dash.borders !== false);
	const mode = layoutMode(box.width);
	return { model, theme, box, mode, spec: specFor(mode), opts, dash };
}

function titleHeader({ box, theme, model }: SectionContext<unknown>): string[] {
	return [box.header(`${accent(theme, "pi-goal-x")} ${frame(theme, `─ ${model.title}`)}`)];
}

function verificationSection({ box, model }: SectionContext<unknown>): string[] {
	if (!model.goalVerificationContract) return [];
	return [box.rule(t("Verification")), ...box.wrapped("", model.goalVerificationContract)];
}

// ── compact dashboard ───────────────────────────────────────────────────────

interface CompactOptions extends DashboardLook {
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
	if (model.status.code === "complete") {
		return [box.line(`${success(theme, "✓")} ${success(theme, t("All required work is complete."))}`)];
	}
	return [box.line(model.idlePacing ? fit(model.idlePacing, box.inner) : statusLine(theme, model))];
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

/**
 * The Tasks rule carries the counts (`✓N done · M open`, skipped counts as
 * done), the task progress bar and, beside it, the current task's subtask bar.
 * Narrow drops the word `Sub` so the counts fit at 50 columns; minimal omits
 * the segment, since two bars cannot share 38 inner columns.
 */
function compactTasks(ctx: CompactContext): string[] {
	const { box, theme, model, mode, spec, topLevel, taskRows, opts } = ctx;
	if (model.taskTree.length === 0) return [];
	const offset = opts.scrollOffset ?? anchoredScrollOffset(topLevel, taskRows);
	const viewport = deriveTaskListViewport(topLevel.length, taskRows, offset);
	const progress = model.taskProgress;
	const label = progress ? t("Tasks · ✓{done} done · {open} open", { done: progress.completed, open: progress.total - progress.completed }) : t("Tasks");
	let right = progress ? progressBar(theme, progress.percentage, spec.headerBarWidth) : "";
	const current = model.currentTask;
	if (current && current.totalSubtasks > 0 && mode !== "minimal") {
		const subBar = progressBar(theme, current.subtaskPercentage, spec.subtaskBarWidth);
		const subWord = mode === "narrow" ? "" : `${t("Sub")} `;
		right += `${muted(theme, ` · ${subWord}`)}${muted(theme, `${current.completedSubtasks}/${current.totalSubtasks}`)} ${subBar}`;
	}
	// maxTaskRows 0 keeps the counts row and drops the list under it.
	if (taskRows === 0) return [box.rule(label, right)];
	return [box.rule(label, right), ...renderCompactTaskRows(theme, topLevel, viewport, box.inner).map((row) => box.line(row))];
}

/** All top-level tasks done and no current task. */
function compactAllTasksDone({ box, theme, model }: CompactContext): string[] {
	if (model.currentTask || !model.taskProgress || model.taskProgress.completed !== model.taskProgress.total || model.status.code === "complete") return [];
	return [box.line(`${muted(theme, t("Current"))}  ${accent(theme, t("All tasks complete"))}`)];
}

function compactCurrentTask({ box, theme, model, mode }: CompactContext): string[] {
	const current = model.currentTask;
	if (!current) return [];
	if (mode === "minimal") {
		return [box.line(`${accent(theme, "▸")} ${accent(theme, fit(current.title, box.inner - 3))}`)];
	}
	const currentLabel = t("Current");
	const titleBudget = box.inner - visibleWidth(`${currentLabel}  ${current.id} · `);
	return [box.line(`${muted(theme, currentLabel)}  ${accent(theme, current.id)} · ${accent(theme, fit(current.title, titleBudget))}`)];
}

/** Goal-level verification: the contract squeezed onto one truncated line. */
function compactVerification({ box, theme, model, mode }: CompactContext): string[] {
	if (!model.goalVerificationContract || mode === "minimal") return [];
	const verify = t("Verify");
	return [box.line(`${muted(theme, verify)}   ${fit(model.goalVerificationContract.replace(/\s+/g, " "), box.inner - visibleWidth(verify) - 3)}`)];
}

/** Why the goal is blocked or paused, and what to do about it. */
function compactStopDetails({ box, theme, model, spec }: CompactContext): string[] {
	const lines: string[] = [];
	const { status } = model;
	if (status.code === "blocked") {
		const blocker = t("Blocker");
		const action = t("Action");
		if (status.reason) lines.push(box.line(`${theme.fg("error", blocker)}  ${muted(theme, fit(status.reason, box.inner - visibleWidth(blocker) - 2))}`));
		if (spec.showPauseAction && status.suggestedAction) lines.push(box.line(`${muted(theme, action)}   ${fit(status.suggestedAction, box.inner - visibleWidth(action) - 3)}`));
	}
	if (status.code === "paused" && status.reason) {
		const reason = t("Reason");
		lines.push(box.line(`${muted(theme, reason)}   ${fit(status.reason, box.inner - visibleWidth(reason) - 3)}`));
	}
	return lines;
}

function compactFilePath({ box, theme, model, spec }: CompactContext): string[] {
	if (!spec.showPath || !model.filePath) return [];
	return [box.line(dim(theme, `${t("File")}     ${model.filePath}`))];
}

/**
 * Footer hint on the left, auditor dot bottom-right: green when the focused
 * goal's independent auditor is on, muted gray when off. Wide and medium add a
 * right-aligned note naming the toggle chord; narrow and minimal keep the dot.
 */
function compactFooter({ box, theme, model, mode, topLevel, taskRows, opts }: CompactContext): string[] {
	const keybindings = opts.keybindings ?? DEFAULT_GOAL_KEYBINDINGS.dashboard;
	const roomy = mode === "wide" || mode === "medium";
	const toggleShortcut = formatGoalKeybinding(keybindings.toggleExpand);
	const scrollShortcut = `${formatGoalKeybinding(keybindings.scrollUp)}/${formatGoalKeybinding(keybindings.scrollDown)}`;
	const defaults = DEFAULT_GOAL_KEYBINDINGS.dashboard;
	const usesDefaultScrollKeys = keybindings.scrollUp === defaults.scrollUp && keybindings.scrollDown === defaults.scrollDown;
	const scrollHint = usesDefaultScrollKeys ? (mode === "minimal" ? "↑↓" : "Ctrl+Shift+↑↓") : scrollShortcut;
	const expandHint = !bindingKeys(keybindings.toggleExpand).length ? "" : roomy ? t("{key}: expand tasks", { key: toggleShortcut }) : t("{key}: expand", { key: toggleShortcut });
	const listOverflows = taskRows > 0 && topLevel.length > taskRows;
	const footerHint = opts.footerHint
		?? (listOverflows ? (roomy ? t("{key}: expand · {scroll}: scroll", { key: toggleShortcut, scroll: scrollHint }) : t("{scroll}: scroll", { scroll: scrollHint })) : expandHint);
	const auditorDot = model.auditorEnabled ? success(theme, "●") : muted(theme, "●");
	const auditorKey = opts.auditorKey ?? "ctrl+shift+a";
	const right = roomy && bindingKeys(auditorKey).length
		? `${frame(theme, t("{key}: toggle auditor", { key: formatGoalKeybinding(auditorKey) }))} ${auditorDot}`
		: auditorDot;
	return [box.footer(footerHint, right)];
}

const COMPACT_SECTIONS: Array<KeyedSection<CompactContext>> = [
	[null, titleHeader],
	["status", compactStatus],
	["scheduling", compactScheduling],
	["budget", compactBudget],
	["tasks", compactTasks],
	["tasks", compactAllTasksDone],
	["current", compactCurrentTask],
	["verify", compactVerification],
	["stop", compactStopDetails],
	["file", compactFilePath],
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
		taskRows: compactRowBudget(base.box.width, maxTaskRows),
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
	if (model.status.code === "complete") return [fit(`${success(theme, "✓")} ${success(theme, t("All required work is complete."))}`, width)];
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
	keybindings?: GoalDashboardKeybindings;
}

type ExpandedContext = SectionContext<ExpandedOptions>;

/** Status line, scheduling rows, file path and budget, in that order. */
function expandedSummary({ box, theme, model, spec }: ExpandedContext): string[] {
	const lines = [box.line(statusLine(theme, model))];
	for (const row of model.scheduling ?? []) lines.push(box.line(muted(theme, fit(row, box.inner))));
	if (spec.showPath && model.filePath) lines.push(box.line(dim(theme, t("File: {path}", { path: model.filePath }))));
	if (model.budget) {
		lines.push(box.line(`${theme.fg("mdHeading", "⛽")} ${muted(theme, t("Budget {value}", { value: formatBudget(model.budget.used, model.budget.total) }))}`));
	}
	return lines;
}

function expandedProgress({ box, theme, model, spec }: ExpandedContext): string[] {
	const progress = model.taskProgress;
	if (!progress) return [];
	const bar = progressBar(theme, progress.percentage, Math.max(10, spec.barWidth + 8));
	return [
		box.rule(t("Progress")),
		box.line(`${bar} ${muted(theme, t("{done}/{total} tasks · {percent}%", { done: progress.completed, total: progress.total, percent: progress.percentage }))}`),
	];
}

/**
 * A window over the recursive task tree. With no explicit rows the whole tree
 * is shown; with a row budget the panel stays bounded and the arrow keys move
 * the window.
 */
function expandedTasks({ box, theme, model, opts }: ExpandedContext): string[] {
	if (model.taskTree.length === 0) return [];
	const totalRows = model.taskTree.length;
	const rows = opts.rows ?? totalRows;
	const offset = opts.scrollOffset ?? anchoredScrollOffset(model.taskTree, rows);
	const viewport = deriveTaskListViewport(totalRows, rows, offset);
	const lines = [box.rule(t("Tasks"))];
	if (viewport.hiddenAbove > 0) lines.push(box.line(dim(theme, moreAboveText(viewport.hiddenAbove))));
	for (const node of model.taskTree.slice(viewport.offset, viewport.offset + viewport.rows)) {
		lines.push(box.line(renderTaskRow(theme, node, Math.min(node.depth, 6), box.inner)));
	}
	if (viewport.hiddenBelow > 0) lines.push(box.line(dim(theme, moreBelowText(viewport.hiddenBelow))));
	return lines;
}

function expandedCurrentTask({ model, theme, box, spec }: ExpandedContext): string[] {
	return model.currentTask ? renderCurrentTaskBlock(model, theme, box.width, spec.barWidth, box.borders) : [];
}

function expandedActivity({ model, theme, box }: ExpandedContext): string[] {
	return model.recentActivity.length > 0 ? renderActivityBlock(model.recentActivity, theme, box.width, box.borders) : [];
}

function expandedFooter({ box, opts }: ExpandedContext): string[] {
	const closeKeys = [opts.keybindings?.collapse ?? "escape", opts.keybindings?.toggleExpand ?? DEFAULT_GOAL_KEYBINDINGS.dashboard.toggleExpand].flatMap(bindingKeys);
	return [box.footer(closeKeys.length ? t("{keys}: collapse", { keys: closeKeys.map(formatGoalKeybinding).join("/") }) : "")];
}

const EXPANDED_SECTIONS: Array<KeyedSection<ExpandedContext>> = [
	[null, titleHeader],
	["status", expandedSummary],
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
): string[] {
	const box = new Box(theme, width, borders);
	const current = model.currentTask!;
	const lines = [
		box.rule(t("Current task")),
		box.line(`${accent(theme, current.id)} · ${fit(current.title, box.inner - visibleWidth(`${current.id} · `))}`),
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
export function renderActivityBlock(items: GoalActivityItem[], theme: Theme, width: number, borders = true): string[] {
	const box = new Box(theme, width, borders);
	const lines = [box.rule(t("Recent activity"))];
	for (const item of items) {
		const marker = activityMarker(item);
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
		box.header(frame(theme, `pi-goal-x ─ ${t("Goal focus required")}`)),
		box.line(muted(theme, goals)),
		box.line(muted(theme, t("Run {command} to choose the goal for this session.", { command: uiCommandHint("goal-focus", commands) }))),
		box.footer(""),
	];
}
