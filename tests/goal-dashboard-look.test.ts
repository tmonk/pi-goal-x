/* oxlint-disable no-control-regex -- the tests read terminal colour codes */
/**
 * The dashboard look settings: style, pill, bar, times, spacing, colours and
 * markers. Display only; with none set the dashboard is drawn as before.
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";

import { visibleWidth } from "@earendil-works/pi-tui";
import { parseSettingsLayer } from "../extensions/settings/schema.ts";
import { lookTheme, lookOf } from "../extensions/widgets/dashboard-look.ts";
import { deriveGoalDashboardModel } from "../extensions/widgets/goal-dashboard-model.ts";
import { renderCompactDashboard, renderExpandedDashboard } from "../extensions/widgets/goal-dashboard-renderer.ts";
import { renderGoalWidgetLines } from "../extensions/widgets/goal-widget.ts";
import type { GoalRecord, GoalTask } from "../extensions/goal-record.ts";
import type { GoalDashboardSettings } from "../extensions/settings/schema.ts";

const COLORS: Record<string, string> = { accent: "1", success: "2", error: "3", warning: "4", dim: "5", muted: "6", text: "7", mdHeading: "8" };
const theme = {
	fg: (c: string, v: string) => { if (!COLORS[c]) throw new Error(`Unknown theme color: ${c}`); return `\x1b[38;5;${COLORS[c]}m${v}\x1b[39m`; },
	bg: (c: string, v: string) => `\x1b[48;5;9m${v}\x1b[49m`,
	bold: (v: string) => v,
	inverse: (v: string) => `\x1b[7m${v}\x1b[27m`,
} as never;
const plain = (lines: string[]) => lines.join("\n").replace(/\x1b\[[0-9;]*m/g, "");
const task = (id: string, title: string, status: GoalTask["status"] = "pending", completedAt?: string): GoalTask => ({ id, title, status, ...(completedAt ? { completedAt } : {}) });
const goal = (): GoalRecord => ({
	id: "g1", objective: "Ship it", status: "active", autoContinue: true, sisyphus: false,
	usage: { tokensUsed: 22800, activeSeconds: 2000 },
	createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", activePath: ".pi/goals/active_goal_g1.md",
	taskList: { tasks: [task("t1", "one", "complete", "2026-01-01T00:02:00.000Z"), task("t2", "two"), task("t3", "three")], blockCompletion: false, proposedAt: "2026-01-01T00:00:00.000Z" },
	currentTaskId: "t2",
}) as GoalRecord;
const events = [{ type: "task_started", goalId: "g1", taskId: "t1", at: "2026-01-01T00:00:00.000Z" }, { type: "task_started", goalId: "g1", taskId: "t2", at: "2026-01-01T00:02:00.000Z" }] as never;
const model = () => deriveGoalDashboardModel(goal(), { focused: true, otherOpenGoals: 0, ledgerEvents: events, now: Date.parse("2026-01-01T00:05:00.000Z") })!;
const draw = (dashboard: GoalDashboardSettings, width = 90) => renderCompactDashboard(model(), theme, width, { dashboard });
const parse = (dashboard: unknown) => parseSettingsLayer({ dashboard }, "global", "(test)");

describe("parsing the look settings", () => {
	it("accepts every look key", () => {
		const { layer, diagnostics } = parse({ style: "box", pill: "text", bar: "ascii", times: false, spacing: false, colors: { success: "#00ff88", panel: "none", edge: "accent" }, markers: { current: ">", done: "✓" } });
		assert.deepEqual(diagnostics, []);
		assert.equal(layer.dashboard?.style, "box");
		assert.equal(layer.dashboard?.colors?.success, "#00ff88");
		assert.equal(layer.dashboard?.markers?.current, ">");
	});
	it("reports mistakes without dropping the good keys", () => {
		const { layer, diagnostics } = parse({ style: "round", pill: "text", bar: 3, times: "yes", colors: { success: "#12", nope: "accent", edge: "a b" }, markers: { done: "toolong", current: "▸" } });
		assert.equal(layer.dashboard?.pill, "text");
		assert.equal(layer.dashboard?.markers?.current, "▸");
		assert.equal(layer.dashboard?.style, undefined);
		assert.equal(layer.dashboard?.colors?.success, undefined);
		assert.equal(layer.dashboard?.markers?.done, undefined);
		assert.ok(diagnostics.length >= 7, diagnostics.map((d) => d.message).join("; "));
	});
	it("colors and markers must be objects", () => {
		assert.equal(parse({ colors: "red" }).diagnostics.length, 1);
		assert.equal(parse({ markers: [1] }).diagnostics.length, 1);
	});
});

describe("drawing with a look", () => {
	it("no look keeps the very same theme", () => {
		assert.equal(lookTheme(theme, {}), theme);
		assert.equal(lookTheme(theme, { maxTaskRows: 3 }), theme);
		assert.equal(lookOf(theme).style, "panel");
	});
	it("the wrapped theme is kept while the settings object is the same", () => {
		const dash: GoalDashboardSettings = { style: "box" };
		assert.equal(lookTheme(theme, dash), lookTheme(theme, dash));
		assert.notEqual(lookTheme(theme, dash), lookTheme(theme, { style: "box" }));
	});
	it("borders: false is the plain style", () => {
		assert.doesNotMatch(plain(draw({ borders: false })), /▌/);
		assert.equal(lookOf(lookTheme(theme, { borders: false })).style, "plain");
	});
	it("the box style draws box lines that fit at every width", () => {
		const text = plain(draw({ style: "box" }));
		assert.match(text, /^╭─+╮/);
		assert.match(text, /╰─+╯$/);
		assert.doesNotMatch(text, /▌/);
		for (let width = 10; width <= 160; width += 3) {
			for (const lines of [draw({ style: "box" }, width), renderExpandedDashboard(model(), theme, width, { dashboard: { style: "box" } })]) {
				for (const line of lines) assert.ok(visibleWidth(line) <= Math.max(10, width), `${width}: ${JSON.stringify(line)}`);
				assert.equal(visibleWidth(lines[0]!), Math.max(10, width));
				assert.equal(visibleWidth(lines.at(-1)!), Math.max(10, width));
			}
		}
	});
	it("the pill can be filled, plain text or in brackets", () => {
		assert.match(plain(draw({})), /RUNNING/);
		assert.match(draw({}).join("\n"), /\x1b\[7m/);
		assert.doesNotMatch(draw({ pill: "text" }).join("\n"), /\x1b\[7m|\[RUNNING\]/);
		assert.match(plain(draw({ pill: "brackets" })), /\[RUNNING\]/);
	});
	it("bar styles", () => {
		assert.match(plain(draw({})), /━{5,}/);
		assert.match(plain(draw({ bar: "blocks" })), /█+░+/);
		assert.match(plain(draw({ bar: "ascii" })), /\[#+-+\]/);
	});
	it("the time column and the spacing rows can be switched off", () => {
		assert.match(plain(draw({})), /2m00s/);
		assert.doesNotMatch(plain(draw({ times: false })), /t[12] .*\dm\d\ds/);
		const roomy = draw({}).length;
		const tight = draw({ spacing: false });
		assert.ok(tight.length < roomy);
		assert.ok(tight.every((line) => plain([line]).trim() !== "▌"), "no empty panel rows");
	});
	it("custom markers", () => {
		const text = plain(draw({ markers: { current: ">", done: "x", pending: "-", skipped: "s" } }));
		assert.match(text, /x t1/);
		assert.match(text, /> t2/);
		assert.match(text, /- t3/);
	});
	it("colours: a hex value paints true colour, a theme colour name is used, an unknown name falls back", () => {
		assert.match(draw({ colors: { edge: "#ff8800" } }).join("\n"), /\x1b\[38;2;255;136;0m▌/);
		assert.match(draw({ colors: { success: "accent" } }).join("\n"), /\x1b\[38;5;1m✓/);
		assert.match(draw({ colors: { success: "notAColor" } }).join("\n"), /\x1b\[38;5;2m✓/);
		assert.match(draw({ colors: { panel: "#101820" } }).join("\n"), /\x1b\[48;2;16;24;32m/);
		assert.doesNotMatch(draw({ colors: { panel: "none", band: "none" } }).join("\n"), /\x1b\[48;/);
	});
	it("a theme with no background support still draws", () => {
		const bare = { fg: (_c: string, v: string) => v, bold: (v: string) => v } as never;
		for (const style of ["panel", "box", "plain"] as const) {
			const lines = renderCompactDashboard(model(), bare, 80, { dashboard: { style, pill: "filled" } });
			assert.ok(lines.length > 3);
			assert.match(lines.join("\n"), /\[RUNNING\]/);
		}
	});
	it("the widget and the audit card use the same look", () => {
		const lines = renderGoalWidgetLines(goal(), theme, 80, { dashboard: { style: "box" }, ledgerEvents: events });
		assert.match(plain(lines), /^╭/);
		const audit = renderGoalWidgetLines(goal(), theme, 80, { dashboard: { style: "box" }, auditorProgress: { auditorLabel: "x", startedAt: 0, checks: [] } as never });
		assert.match(plain(audit), /^╭/);
	});
	it("every look fits every width in every state", () => {
		const looks: GoalDashboardSettings[] = [{ style: "box", spacing: false }, { style: "plain", pill: "text", bar: "blocks" }, { markers: { current: "◆", done: "◇" }, times: false }];
		for (const status of ["active", "paused", "blocked", "budget_limited", "complete"] as const) {
			const m = deriveGoalDashboardModel({ ...goal(), status, pauseReason: "Waiting for a person", pauseSuggestedAction: "Run /goal-resume" } as never, { focused: true, otherOpenGoals: 1, ledgerEvents: events, now: Date.parse("2026-01-01T00:05:00.000Z") })!;
			for (const dashboard of looks) for (let width = 10; width <= 140; width += 2) {
				for (const line of [...renderCompactDashboard(m, theme, width, { dashboard }), ...renderExpandedDashboard(m, theme, width, { dashboard })]) assert.ok(visibleWidth(line) <= width, `${status} ${width}: ${JSON.stringify(line)}`);
			}
		}
	});
});
