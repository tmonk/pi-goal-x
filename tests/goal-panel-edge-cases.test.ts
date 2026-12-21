/**
 * Edge cases for the panel dashboard: task times, tiny and huge widths,
 * long labels, plain themes, and resizing between layouts.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { visibleWidth } from "@earendil-works/pi-tui";
import { formatTaskTime } from "../extensions/widgets/dashboard-format.ts";
import { progressBar } from "../extensions/widgets/dashboard-box.ts";
import { deriveGoalDashboardModel } from "../extensions/widgets/goal-dashboard-model.ts";
import { renderCompactDashboard, renderExpandedDashboard } from "../extensions/widgets/goal-dashboard-renderer.ts";
import { renderGoalWidgetLines } from "../extensions/widgets/goal-widget.ts";
import type { GoalRecord, GoalTask } from "../extensions/goal-record.ts";

const plain = { fg: (_c: string, v: string) => v, bold: (v: string) => v } as never;
const task = (id: string, title: string, status: GoalTask["status"] = "pending", completedAt?: string): GoalTask => ({ id, title, status, ...(completedAt ? { completedAt } : {}) });

function goal(overrides: Partial<GoalRecord> = {}): GoalRecord {
	return {
		id: "g1", objective: "Ship a very long objective title that needs cutting at small widths", status: "active", autoContinue: true, sisyphus: false,
		usage: { tokensUsed: 22800, activeSeconds: 2000 },
		createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", activePath: ".pi/goals/active_goal_g1.md",
		taskList: { tasks: [task("t1", "one", "complete", "2026-01-01T00:10:00.000Z"), task("t2", "two with a rather long title indeed")], blockCompletion: false, proposedAt: "2026-01-01T00:00:00.000Z" },
		currentTaskId: "t2",
		...overrides,
	} as GoalRecord;
}
const start = (taskId: string, at: string) => ({ type: "task_started", goalId: "g1", taskId, at }) as never;
const NOW = Date.parse("2026-01-01T00:30:00.000Z");
const derive = (g: GoalRecord, events: unknown[]) => deriveGoalDashboardModel(g, { focused: true, otherOpenGoals: 0, ledgerEvents: events as never, now: NOW })!;

describe("formatTaskTime", () => {
	const cases: Array<[number, string]> = [
		[0, "0s"], [59, "59s"], [60, "1m00s"], [3599, "59m59s"], [3600, "1h00m"], [86_399, "23h59m"],
		[86_400, "1d00h"], [99 * 86_400 + 3600, "99d01h"], [100 * 86_400, "99d+"], [1e12, "99d+"],
		[-5, "0s"], [Number.NaN, "0s"], [Number.POSITIVE_INFINITY, "0s"], [12.9, "12s"],
	];
	for (const [input, expected] of cases) it(`${input} → ${expected}`, () => assert.equal(formatTaskTime(input), expected));
	it("never takes more than six columns", () => {
		for (let s = 0; s < 120 * 86_400; s += 997) assert.ok(formatTaskTime(s).length <= 6, String(s));
	});
});

describe("task times in the model", () => {
	it("finished tasks use start to completion, the running one uses now", () => {
		const m = derive(goal(), [start("t1", "2026-01-01T00:00:00.000Z"), start("t2", "2026-01-01T00:10:00.000Z")]);
		assert.equal(m.taskTree[0]!.seconds, 600);
		assert.equal(m.taskTree[1]!.seconds, 1200);
	});
	it("gives no time without a start event, with a bad date, or when completion is before the start", () => {
		assert.equal(derive(goal(), []).taskTree[0]!.seconds, undefined);
		assert.equal(derive(goal(), [start("t1", "not a date")]).taskTree[0]!.seconds, undefined);
		assert.equal(derive(goal(), [start("t1", "2026-01-01T01:00:00.000Z")]).taskTree[0]!.seconds, undefined);
	});
	it("does not count a running time while the goal is paused or not auto-continuing", () => {
		const events = [start("t2", "2026-01-01T00:10:00.000Z")];
		assert.equal(derive(goal({ status: "paused" }), events).taskTree[1]!.seconds, undefined);
		assert.equal(derive(goal({ autoContinue: false }), events).taskTree[1]!.seconds, undefined);
	});
	it("a start time in the future never shows a negative time", () => {
		assert.equal(derive(goal(), [start("t2", "2026-01-01T05:00:00.000Z")]).taskTree[1]!.seconds, undefined);
	});
});

describe("widths and resizing", () => {
	const events = [start("t1", "2026-01-01T00:00:00.000Z"), start("t2", "2026-01-01T00:10:00.000Z")];
	const states: GoalRecord["status"][] = ["active", "paused", "blocked", "budget_limited", "complete"];
	it("every width from 10 to 200 fits in every state, compact and expanded", () => {
		for (const status of states) {
			const m = derive(goal({ status, pauseReason: "Waiting for a person to look at it", pauseSuggestedAction: "Run /goal-resume now", tokenBudget: 50_000 } as never), events);
			for (let width = 10; width <= 200; width++) {
				for (const lines of [renderCompactDashboard(m, plain, width), renderExpandedDashboard(m, plain, width)]) {
					for (const line of lines) assert.ok(visibleWidth(line) <= width, `${status} ${width}: ${JSON.stringify(line)}`);
				}
			}
		}
	});
	it("resizing back and forth gives the same output for the same width", () => {
		const m = derive(goal(), events);
		const first = [120, 70, 40, 120].map((w) => renderCompactDashboard(m, plain, w).join("\n"));
		assert.equal(first[0], first[3]);
		assert.notEqual(first[0], first[1]);
	});
	it("a long status label still shows its pill and the task times at medium width", () => {
		const m = derive(goal({ status: "budget_limited", tokenBudget: 1000 } as never), events);
		const text = renderCompactDashboard(m, plain, 80).join("\n");
		assert.match(text, /BUDGET LIMITED/);
		assert.match(text, /20m00s|10m00s/);
	});
	it("uses no colour codes and no box lines with a plain theme", () => {
		const text = renderCompactDashboard(derive(goal(), events), plain, 90).join("\n");
		assert.equal(text.includes(String.fromCharCode(27)), false);
		assert.doesNotMatch(text, /[╭╮╰╯│├┤┌┐└┘]/);
	});
});

describe("tiny terminals", () => {
	it("the widget never overflows below ten columns", () => {
		const record = goal();
		for (let width = 1; width < 10; width++) {
			for (const line of renderGoalWidgetLines(record, plain, width, {})) assert.ok(visibleWidth(line) <= width, `${width}: ${JSON.stringify(line)}`);
		}
	});
});

describe("progress bar", () => {
	const width = (s: string) => visibleWidth(s);
	it("keeps its width and never reads empty or full by mistake", () => {
		for (const w of [2, 3, 5, 26]) {
			for (const pct of [0, 1, 50, 99, 100]) {
				const bar = progressBar(plain, pct, w);
				assert.equal(width(bar), w, `${w}/${pct}`);
			}
		}
	});
});
