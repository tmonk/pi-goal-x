/**
 * Everything drawn in a terminal, at every size. Fixed-width tests only see the sizes their author
 * thought of; the dialog that hid tasks after a wrapped line (#204) looked fine at 100 columns.
 * Each walk draws a random goal (nested tasks, long, wide and styled text) at random widths and
 * heights and checks what must hold at any size: no line is wider than the terminal, nothing throws,
 * and a list that does not fit says how many rows it left out.
 * Scale up with RENDER_FUZZ_FROM, RENDER_FUZZ_TO and RENDER_FUZZ_SIZES.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { visibleWidth } from "@earendil-works/pi-tui";
import { random } from "./support/cache-walk.ts";
import { createMockExtensionContext, createMockTheme, createMockTUI } from "./support/tui-test-utils.ts";
import { createGoal, type GoalTask } from "../extensions/goal-record.ts";
import { renderAuditorWidgetLines, renderAuditResultCardView, renderGoalWidgetLines, type GoalWidgetRecord } from "../extensions/widgets/goal-widget.ts";
import { renderConfirmationTasks, showTaskConfirmation } from "../extensions/goal-task-confirmation.ts";
import { runGoalQuestionnaire } from "../extensions/goal-questionnaire.ts";
import { fitDialogLines, findProposalPresentationSegments } from "../extensions/goal-dialog-fit.ts";

const FROM = Number(process.env.RENDER_FUZZ_FROM ?? 1);
const TO = Number(process.env.RENDER_FUZZ_TO ?? 12);
const SIZES = Number(process.env.RENDER_FUZZ_SIZES ?? 12);

const WORDS = ["alpha", "build the parser", "日本語のタスク名", "emoji 🚀 launch", "\u001b[31mred\u001b[0m text", "a-very-long-unbroken-identifier-that-never-wraps-anywhere-at-all", "x", "wide ＷＩＤＥ"];
const theme = createMockTheme();

function text(rand: () => number, max: number): string {
	return Array.from({ length: 1 + Math.floor(rand() * max) }, () => WORDS[Math.floor(rand() * WORDS.length)]).join(" ");
}

function tasks(rand: () => number, depth: number, prefix: string): GoalTask[] {
	return Array.from({ length: 1 + Math.floor(rand() * (depth === 0 ? 8 : 3)) }, (_, i) => ({
		id: `${prefix}${i + 1}`,
		title: text(rand, 6),
		status: (["pending", "complete", "skipped"] as const)[Math.floor(rand() * 3)]!,
		...(rand() < 0.4 ? { verificationContract: text(rand, 12) } : {}),
		...(rand() < 0.3 ? { evidence: text(rand, 8) } : {}),
		...(depth < 2 && rand() < 0.4 ? { subtasks: tasks(rand, depth + 1, `${prefix}${i + 1}.`) } : {}),
	}));
}

const statuses = ["active", "paused", "blocked", "budget_limited", "complete"] as const;

function size(rand: () => number): { width: number; rows: number } {
	// Mostly sensible terminals, sometimes absurd ones.
	return rand() < 0.2 ? { width: 1 + Math.floor(rand() * 20), rows: 1 + Math.floor(rand() * 6) } : { width: 20 + Math.floor(rand() * 200), rows: 6 + Math.floor(rand() * 60) };
}

function assertFits(lines: string[], width: number, what: string): void {
	for (const line of lines) assert.ok(visibleWidth(line) <= width, `${what}: a line is ${visibleWidth(line)} wide at width ${width}: ${JSON.stringify(line)}`);
}

function dialog(taskList: GoalTask[], rows: number, baseFrameLines: number, width: number): string[] {
	const ctx = createMockExtensionContext();
	void runGoalQuestionnaire(ctx, [{
		id: "confirm",
		question: "Confirm Goal Draft",
		context: `Objective: ship it.\n\nTasks proposed for confirmation:\n${renderConfirmationTasks(taskList, 0).join("\n")}\n\nAuditor for this goal: enabled.`,
		options: ["Confirm — create this goal now", "Continue chatting — keep refining", "Cancel — discard this draft"],
		recommended: 0,
		allowCustom: false,
	}], { defaultEnabled: true });
	const { tui } = createMockTUI();
	const host = Object.assign(tui, { terminal: { rows }, previousLines: Array.from({ length: baseFrameLines }, () => "x") });
	const component = ctx._customCalls[0]!.factory(host, theme, {}, () => {}) as unknown as { render(width: number): string[] };
	return component.render(width);
}

/** The small task-list confirmation box that `set_goal_tasks` opens. */
function taskConfirmation(taskList: GoalTask[], width: number): string[] {
	const ctx = createMockExtensionContext();
	void showTaskConfirmation(ctx, renderConfirmationTasks(taskList, 0).join("\n"));
	const { tui } = createMockTUI();
	const component = ctx._customCalls[0]!.factory(tui, theme, {}, () => {}) as unknown as { render(width: number): string[] };
	return component.render(width);
}

function walk(seed: number): void {
	const rand = random(seed);
	for (let i = 0; i < SIZES; i++) {
		const { width, rows } = size(rand);
		const taskList = tasks(rand, 0, "t");
		const goal: GoalWidgetRecord = {
			...createGoal({ objective: text(rand, 30), autoContinue: rand() < 0.5, sisyphus: rand() < 0.5 }),
			status: statuses[Math.floor(rand() * statuses.length)]!,
			usage: { activeSeconds: Math.floor(rand() * 100000), tokensUsed: Math.floor(rand() * 5e7) },
			...(rand() < 0.5 ? { tokenBudget: 1000 + Math.floor(rand() * 1e6) } : {}),
			taskList: { tasks: taskList, blockCompletion: rand() < 0.5, proposedAt: "2026-01-01T00:00:00.000Z" },
			activePath: ".pi/goals/g.md",
		} as GoalWidgetRecord;
		const at = `seed ${seed}, ${width}x${rows}`;

		for (const expanded of [false, true]) {
			const lines = renderGoalWidgetLines(goal, theme, width, { expanded, openGoalCount: Math.floor(rand() * 4), terminalRows: rows });
			assertFits(lines, width, `${at} dashboard${expanded ? " (expanded)" : ""}`);
		}
		assertFits(renderGoalWidgetLines(null, theme, width, { openGoalCount: 3, terminalRows: rows }), width, `${at} unfocused panel`);
		const progress = { phase: (["running", "tool_executing", "producing_report", "thinking", "done"] as const)[Math.floor(rand() * 5)]!, recentOutput: [text(rand, 10), text(rand, 10)], elapsedMs: Math.floor(rand() * 1e7), currentTool: "read", currentToolArgs: text(rand, 10), label: text(rand, 5), percentage: Math.floor(rand() * 101), auditorLabel: text(rand, 3) };
		for (const expanded of [false, true]) assertFits(renderGoalWidgetLines(goal, theme, width, { auditorProgress: progress, expanded, terminalRows: rows }), width, `${at} audit progress`);
		assertFits(renderAuditorWidgetLines(progress, theme, width, { verdict: "disapproved" }), width, `${at} failed audit`);
		for (const verdict of ["approved", "disapproved", "error"] as const) assertFits(renderAuditResultCardView({ verdict, report: text(rand, 80) }, theme, width), width, `${at} audit card ${verdict}`);

		assertFits(taskConfirmation(taskList, width), width, `${at} task list confirmation`);

		// The confirmation dialog: bounded, inside the terminal, and honest about what it left out.
		const baseFrameLines = Math.floor(rand() * rows);
		const lines = dialog(taskList, rows, baseFrameLines, Math.max(width, 20));
		assertFits(lines, Math.max(width, 20), `${at} confirmation dialog`);
		assert.ok(lines.length <= Math.max(rows, 4) + 1, `${at} confirmation dialog is ${lines.length} lines in ${rows} rows`);
	}
}

for (let seed = FROM; seed <= TO; seed++) test(`terminal rendering at random sizes, seed ${seed}`, () => walk(seed));

// The fitter on its own, with every kind of task line: one row per task, wrapped contract rows, nested rows.
test("a task list that does not fit says exactly how many rows it left out (#204)", () => {
	for (let seed = 1; seed <= 200; seed++) {
		const rand = random(seed);
		const rowsOfTasks = Array.from({ length: 1 + Math.floor(rand() * 14) }, (_, i) => `${"  ".repeat(Math.floor(rand() * 3))}[ ] t${i}: ${text(rand, 4)}`);
		const wrapped = rowsOfTasks.flatMap(row => rand() < 0.4 ? [row, `    ${text(rand, 5)}`] : [row]);
		const head = ["─", " Confirm Goal Draft", "Tasks proposed for confirmation:"];
		const tail = ["", " Auditor enabled  (press 'a' to toggle)", "", " 1. Confirm", " 2. Cancel", "─"];
		const lines = [...head, ...wrapped, ...tail];
		const segments = findProposalPresentationSegments(lines, head.length + wrapped.length + 1);
		assert.ok(segments, `seed ${seed}: the task section is found`);
		assert.equal(segments!.tasksEnd - segments!.tasksStart, wrapped.length, `seed ${seed}: wrapped rows stay in the task section`);
		const limit = 4 + Math.floor(rand() * 20);
		const fitted = fitDialogLines(lines, limit, 2, segments, null, s => s);
		assert.ok(fitted.length <= limit, `seed ${seed}: ${fitted.length} rows for a limit of ${limit}`);
		assert.equal(fitted.at(-1), "─", `seed ${seed}: the bottom border stays`);
		const shown = fitted.filter(line => /^\s*\[ \] t\d+:/.test(line)).length + fitted.filter(line => line.startsWith("    ") && !/\[ \]/.test(line)).length;
		const note = fitted.find(line => line.startsWith("… +"));
		const hidden = wrapped.length - shown;
		// Below three task rows the one row that fits goes to a task, not to the note.
		if (hidden > 0 && shown >= 2) assert.match(note ?? "", new RegExp(`^… \\+${hidden} more task lines`), `seed ${seed}: ${hidden} rows left out and the dialog says so:\n${fitted.join("\n")}`);
	}
});
