/**
 * Customising pi-goal-x (issue #264): dashboard settings, your own module,
 * texts and extra instructions. All of it is display or opt-in text, so a
 * setup with none of it set must look exactly as before.
 */
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { describe, it } from "node:test";

import { visibleWidth } from "@earendil-works/pi-tui";
import { setTextOverrides, t } from "../extensions/i18n/index.ts";
import { getUserModule, resetUserModule, userModuleStatus } from "../extensions/goal-user-module.ts";
import { buildGoalAuditorPrompt } from "../extensions/goal-auditor-prompt.ts";
import { goalPromptParts } from "../extensions/prompts/goal-prompts.ts";
import { DASHBOARD_ROW_KEYS, parseSettingsLayer } from "../extensions/settings/schema.ts";
import { invalidateGoalSettingsCache } from "../extensions/settings/files.ts";
import { loadSettingsSnapshot, effectiveSettingsReport } from "../extensions/settings/resolve.ts";
import { deriveGoalDashboardModel } from "../extensions/widgets/goal-dashboard-model.ts";
import { renderCompactDashboard, renderExpandedDashboard, renderLineDashboard } from "../extensions/widgets/goal-dashboard-renderer.ts";
import { renderGoalWidgetLines } from "../extensions/widgets/goal-widget.ts";
import type { GoalRecord, GoalTask } from "../extensions/goal-record.ts";
import { tempDir } from "./support/fs.ts";

const ansi = new RegExp(`${String.fromCharCode(27)}\\[[0-9;]*m`, "g");
const theme = { fg: (_c: string, v: string) => v, bold: (v: string) => v } as never;

const task = (id: string, title: string, status: GoalTask["status"] = "pending"): GoalTask => ({ id, title, status });
function goal(): GoalRecord {
	return {
		id: "g1", objective: "Ship it", status: "active", autoContinue: true, sisyphus: false,
		usage: { tokensUsed: 22800, activeSeconds: 2000 },
		createdAt: "2026-01-01T00:00:00.000Z", updatedAt: "2026-01-01T00:00:00.000Z", activePath: ".pi/goals/active_goal_g1.md",
		verificationContract: "Run the tests.",
		taskList: { tasks: [task("t1", "one", "complete"), task("t2", "two", "complete"), task("t3", "three"), task("t4", "four"), task("t5", "five")], blockCompletion: false, proposedAt: "2026-01-01T00:00:00.000Z" },
		currentTaskId: "t3",
	} as GoalRecord;
}
const model = () => deriveGoalDashboardModel(goal(), { focused: true, otherOpenGoals: 0, ledgerEvents: [] })!;
const parse = (raw: unknown, scope: "global" | "project" = "global") => parseSettingsLayer(raw, scope, "(test)");

describe("dashboard settings", () => {
	it("parses every field and reports mistakes without dropping the good ones", () => {
		const { layer, diagnostics } = parse({ dashboard: { mode: "line", borders: false, maxTaskRows: 2, hideCompleted: true, rows: { file: false, nope: true }, colour: 1 } });
		assert.deepEqual(layer.dashboard, { mode: "line", borders: false, maxTaskRows: 2, hideCompleted: true, rows: { file: false } });
		assert.deepEqual(diagnostics.map(d => d.settingPath).sort(), ["dashboard.colour", "dashboard.rows.nope"]);
		assert.equal(parse({ dashboard: { mode: "tiny" } }).diagnostics[0]?.code, "invalid_value");
		assert.equal(parse({ dashboard: { maxTaskRows: -1 } }).diagnostics[0]?.code, "invalid_value");
	});

	it("is unchanged without settings", () => {
		const width = 100;
		assert.deepEqual(renderCompactDashboard(model(), theme, width, { dashboard: {} }), renderCompactDashboard(model(), theme, width));
	});

	it("line mode is one row that fits", () => {
		for (const width of [20, 40, 80]) {
			const lines = renderLineDashboard(model(), theme, width);
			assert.equal(lines.length, 1);
			assert.ok(visibleWidth(lines[0]!) <= width);
		}
		assert.match(renderLineDashboard(model(), theme, 80)[0]!, /goal: .* 2\/5 ▸ t3 · .*22\.8K/);
	});

	it("borders: false draws no box lines and still fits", () => {
		for (const width of [40, 60, 100]) {
			for (const lines of [renderCompactDashboard(model(), theme, width, { dashboard: { borders: false } }), renderExpandedDashboard(model(), theme, width, { dashboard: { borders: false } })]) {
				assert.ok(lines.length > 3);
				for (const line of lines) {
					assert.ok(visibleWidth(line) <= width, line);
					assert.doesNotMatch(line, /[╭╮╰╯│├┤]/);
					assert.notEqual(line, "");
				}
			}
		}
	});

	it("rows can be switched off one by one", () => {
		const full = renderCompactDashboard(model(), theme, 100).join("\n");
		assert.match(full, /Verify/);
		const lean = renderCompactDashboard(model(), theme, 100, { dashboard: { rows: { verify: false, file: false, footer: false } } }).join("\n");
		assert.doesNotMatch(lean, /Verify|File|Ctrl\+Shift/);
		assert.match(lean, /▸ t3/);
	});

	it("maxTaskRows limits the list and 0 keeps only the counts", () => {
		const two = renderCompactDashboard(model(), theme, 100, { dashboard: { maxTaskRows: 2 } }).join("\n");
		assert.equal((two.match(/^▌ [✓▸·~] /gm) ?? []).length, 3, "two list rows plus the current task, which is outside the window");
		const none = renderCompactDashboard(model(), theme, 100, { dashboard: { maxTaskRows: 0 } }).join("\n");
		assert.match(none, /2 of 5/);
		assert.equal((none.match(/^▌ [✓▸·~] /gm) ?? []).length, 1, "only the current task stays");
		assert.doesNotMatch(none, /more task|scroll/);
	});

	it("hideCompleted drops finished tasks from the list but not from the count", () => {
		const out = renderCompactDashboard(model(), theme, 100, { dashboard: { hideCompleted: true } }).join("\n");
		assert.match(out, /2 of 5/);
		assert.doesNotMatch(out, /▌ ✓ t1/);
		assert.match(out, /▸ t3/);
	});
});

describe("settings resolution", () => {
	function withSettings(files: { global?: unknown; project?: unknown }, fn: (cwd: string, env: NodeJS.ProcessEnv) => void): void {
		const dir = fs.realpathSync(tempDir("goal-customising-"));
		try {
			const agent = path.join(dir, "agent");
			fs.mkdirSync(path.join(dir, "proj", ".pi"), { recursive: true });
			fs.mkdirSync(agent, { recursive: true });
			if (files.global) fs.writeFileSync(path.join(agent, "pi-goal-x-settings.json"), JSON.stringify(files.global));
			if (files.project) fs.writeFileSync(path.join(dir, "proj", ".pi", "pi-goal-x-settings.json"), JSON.stringify(files.project));
			invalidateGoalSettingsCache();
			fn(path.join(dir, "proj"), { PI_CODING_AGENT_DIR: agent });
		} finally {
			invalidateGoalSettingsCache();
			fs.rmSync(dir, { recursive: true, force: true });
		}
	}

	it("has no custom keys by default", () => {
		withSettings({}, (cwd, env) => {
			const { value } = loadSettingsSnapshot(cwd, env);
			assert.equal(value.dashboard, undefined);
			assert.equal(value.texts, undefined);
			assert.equal(value.instructions, undefined);
			assert.equal(value.module, undefined);
		});
	});

	it("merges leaf by leaf, project over global, with provenance", () => {
		withSettings({
			global: { dashboard: { mode: "line", rows: { file: false, verify: false } }, texts: { "Goal paused.": "Paused" }, instructions: { auditor: "Be strict." } },
			project: { dashboard: { mode: "full", rows: { verify: true } }, texts: { "Goal resumed.": "Back" }, instructions: { goal: "Use pnpm." } },
		}, (cwd, env) => {
			const snap = loadSettingsSnapshot(cwd, env);
			assert.deepEqual(snap.value.dashboard, { mode: "full", rows: { verify: true, file: false } });
			assert.equal(snap.provenance.get("dashboard.mode")?.source, "project");
			assert.equal(snap.provenance.get("dashboard.rows.file")?.source, "global");
			assert.deepEqual(snap.value.texts, { "Goal paused.": "Paused", "Goal resumed.": "Back" });
			assert.deepEqual(snap.value.instructions, { auditor: "Be strict.", goal: "Use pnpm." });
			assert.match(effectiveSettingsReport(cwd, env).join("\n"), /dashboard\.mode: full \(project\)/);
		});
	});

	it("the module path is read from the global file only", () => {
		assert.equal(parse({ module: "x.mjs" }, "project").diagnostics[0]?.code, "invalid_value");
		assert.equal(parse({ module: "x.mjs" }, "project").layer.module, undefined);
		assert.equal(parse({ module: "x.mjs" }, "global").layer.module, "x.mjs");
	});
});

describe("texts", () => {
	it("replaces the wording and fills placeholders", () => {
		setTextOverrides({ "Goal paused.": "Paused!", "goal: {status}": "G {status}" });
		try {
			assert.equal(t("Goal paused."), "Paused!");
			assert.equal(t("goal: {status}", { status: "running" }), "G running");
			assert.equal(t("Something else"), "Something else");
		} finally { setTextOverrides(undefined); }
		assert.equal(t("Goal paused."), "Goal paused.");
	});
});

describe("instructions", () => {
	it("add text only when set", () => {
		const plain = goalPromptParts(goal(), {}).state;
		const own = goalPromptParts(goal(), { instructions: { goal: "Use pnpm." } }).state;
		assert.doesNotMatch(plain, /Additional instructions/);
		assert.match(own, /Additional instructions from the user:\nUse pnpm\./);
		const audit = (settings: object) => buildGoalAuditorPrompt({ goal: goal(), detailedSummary: "", settings });
		assert.doesNotMatch(audit({}), /Additional instructions/);
		assert.match(audit({ instructions: { auditor: "Be strict." } }), /Additional instructions from the user:\nBe strict\./);
	});
});

describe("your own module", () => {
	function withModule(source: string, fn: (file: string) => Promise<void>): Promise<void> {
		const dir = fs.realpathSync(tempDir("goal-module-"));
		const file = path.join(dir, "mine.mjs");
		fs.writeFileSync(file, source);
		resetUserModule();
		return fn(file).finally(() => { resetUserModule(); fs.rmSync(dir, { recursive: true, force: true }); });
	}
	const loaded = async (file: string) => {
		await new Promise<void>(resolve => { if (getUserModule(file, resolve)) resolve(); });
		return getUserModule(file);
	};

	it("draws your lines, and falls back to the built-in dashboard on a throw or nothing", () => withModule(
		"export function dashboard(model, ctx) { return [`mine ${model.status.code} ${ctx.width} ${ctx.fit('abcdef', 3)}`]; }", async (file) => {
			const mod = await loaded(file);
			const options = { customDashboard: mod!.dashboard as never };
			assert.deepEqual(renderGoalWidgetLines(goal() as never, theme, 80, options).map(line => line.replace(ansi, "")), ["mine running 80 ab…"]);
			assert.match(renderGoalWidgetLines(goal() as never, theme, 80, { customDashboard: () => { throw new Error("boom"); } }).join("\n"), /pi-goal-x/);
			assert.match(renderGoalWidgetLines(goal() as never, theme, 80, { customDashboard: () => undefined }).join("\n"), /pi-goal-x/);
			assert.match(userModuleStatus(file) ?? "", /problem: dashboard: boom/);
		}));

	it("reports a file that does not load", () => withModule("export default (", async (file) => {
		assert.equal(await loaded(file), undefined);
		assert.match(userModuleStatus(file) ?? "", /problem/);
	}));
});

describe("documentation", () => {
	it("the JSON schema lists exactly the keys the parser knows", () => {
		const schema = JSON.parse(fs.readFileSync(new URL("../docs/settings.schema.json", import.meta.url), "utf8")) as { properties: Record<string, { properties?: Record<string, unknown> }> };
		const source = fs.readFileSync(new URL("../extensions/settings/schema.ts", import.meta.url), "utf8");
		const parserCases = [...source.slice(source.indexOf("export function parseSettingsLayer")).matchAll(/case "([\w$]+)":/g)].map(m => m[1]!);
		assert.deepEqual(Object.keys(schema.properties).sort(), [...new Set(parserCases)].sort());
		const rows = Object.keys(schema.properties.dashboard!.properties!.rows ? (schema.properties.dashboard!.properties!.rows as { properties: object }).properties : {});
		assert.deepEqual(rows.sort(), [...DASHBOARD_ROW_KEYS].sort());
	});
});

describe("events", () => {
	it("listeners hear recorded events and a throwing module never breaks them", async () => {
		const { onGoalLedgerEvents, appendLedgerEventsBestEffort } = await import("../extensions/goal-ledger-sink.ts");
		const heard: string[] = [];
		const stop = onGoalLedgerEvents(events => { for (const e of events) heard.push(e.type); });
		const stopBad = onGoalLedgerEvents(() => { throw new Error("bad listener"); });
		try {
			appendLedgerEventsBestEffort({ cwd: "/nonexistent" } as never, [{ type: "task_complete", goalId: "g1", taskId: "t1", at: "2026-01-01T00:00:00.000Z" }], () => {});
		} catch { /* the ledger write may fail; only the listener matters */ }
		stop(); stopBad();
		assert.deepEqual(heard, ["task_complete"]);
	});
});
