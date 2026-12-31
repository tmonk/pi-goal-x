import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { t } from "./i18n/index.ts";
import { scopeName, showGoalControls, type GoalControlsCore } from "./widgets/goal-controls-dialog.ts";
import { type GoalSettings, type SettingsScope } from "./settings/schema.ts";
import { goalSettingsPath, goalGlobalSettingsPath } from "./settings/files.ts";
import { loadSettingsSnapshot, envOverrideFor, type SettingsSnapshot } from "./settings/resolve.ts";
import { settingsVerify, trustVerifyCommand } from "./goal-verify-command.ts";
import type { SettingsMutation } from "./settings/mutate.ts";
import { NO_PROFILE, changeGoalSetting, isOn, rowPaths, settingRows, valueAtPath, type SettingRow } from "./settings/rows.ts";
export { changeGoalSetting };
import {
	AUDITOR_THINKING_LEVELS,
	buildAuditorModelChoices,
	configuredAuditorModelKey,
	filterAuditorModelChoices,
	parseManualAuditorModel,
	thinkingLevelChoices,
	type AuditorChoice,
} from "./auditor-selector.ts";
import type { GoalToolProfile, SchedulerSlice, StateSlice } from "./goal-core-types.ts";

function settingsValue(config: GoalSettings, row: SettingRow): string {
	if (row.kind === "boolean") return isOn(config, row) ? t("on") : t("off");
	const values = rowPaths(row).map(path => valueAtPath(config, path)).filter(value => value !== undefined);
	if (row.kind === "positiveInteger") {
		if (values[0] === undefined) return t("no limit");
		return values[0] === 0 && row.zero ? row.zero : String(values[0]);
	}
	if (row.key === "profile") return config.profile ?? NO_PROFILE;
	if (row.kind === "verify") return config.verify?.join(", ") ?? "";
	return values.length ? values.join("/") : row.path?.[0] === "oracle" && row.kind === "modelSelector" ? t("not set") : t("default");
}

/** Where a row's value comes from, or nothing for a built-in default. */
function sourceLabel(snapshot: SettingsSnapshot, scope: SettingsScope, row: SettingRow): string {
	const sources = rowPaths(row).map(path => snapshot.provenance.get(path.join("."))?.source);
	if (sources.includes("profile")) return t("(from the profile)");
	if (sources.includes("project")) return scope === "project" ? t("(set for this project)") : t("(this project sets its own)");
	if (sources.includes("global")) return t("(set for all projects)");
	return "";
}

const isChanged = (snapshot: SettingsSnapshot, row: SettingRow): boolean =>
	rowPaths(row).some(path => (snapshot.provenance.get(path.join("."))?.source ?? "default") !== "default");

interface RowEdit {
	ctx: ExtensionContext;
	row: SettingRow;
	scope: SettingsScope;
	snapshot: SettingsSnapshot;
	localLayer: Record<string, unknown>;
	/** The first of the row's paths; a model row also has a second. */
	rowPath: string[];
	hasLocalOverride: boolean;
	apply: (scope: SettingsScope, mutation: SettingsMutation) => boolean;
}

function inheritLabelFor(scope: SettingsScope): string {
	return scope === "project" ? t("Use inherited value") : t("Use default (delete global override)");
}

/** The label, what it does, and the name it has in the settings file. */
function rowTitle(row: SettingRow, scope: SettingsScope): string {
	const name = row.kind === "modelSelector" ? rowPaths(row).map(path => path.join(".")).join(", ") : rowPaths(row)[0]!.join(".");
	return [t("{label} ({scope})", { label: row.label, scope: scopeName(scope) }), ...(row.help ? [row.help] : []), t("In the settings file: {name}", { name })].join("\n");
}

async function editBooleanRow(edit: RowEdit): Promise<void> {
	const { ctx, row, scope, snapshot, rowPath, hasLocalOverride, apply } = edit;
	const inheritLabel = inheritLabelFor(scope);
	const effective = isOn(snapshot.value, row);
	const turnOn = t("Turn on ({scope})", { scope: scopeName(scope) });
	const cancel = t("Cancel");
	const actions = [turnOn, t("Turn off ({scope})", { scope: scopeName(scope) })];
	if (hasLocalOverride) actions.push(inheritLabel);
	actions.push(cancel);
	const action = await ctx.ui.select(rowTitle(row, scope), actions);
	if (!action || action === cancel) return;
	if (action === inheritLabel) {
		apply(scope, { op: "unset", path: rowPath });
		return;
	}
	const on = action === turnOn;
	if (on !== effective || !hasLocalOverride) apply(scope, { op: "set", path: rowPath, value: on !== !!row.inverted });
}

async function editIntegerRow(edit: RowEdit): Promise<void> {
	const { ctx, row, scope, snapshot, rowPath, hasLocalOverride, apply } = edit;
	const inheritLabel = inheritLabelFor(scope);
	const min = row.zero ? 0 : 1;
	const cancel = t("Cancel");
	const actions = [t("Change ({scope})…", { scope: scopeName(scope) })];
	if (hasLocalOverride) actions.push(inheritLabel);
	actions.push(cancel);
	const action = await ctx.ui.select(rowTitle(row, scope), actions);
	if (!action || action === cancel) return;
	if (action === inheritLabel) {
		apply(scope, { op: "unset", path: rowPath });
		return;
	}
	const zero = row.zero ? ` (0 = ${row.zero})` : "";
	const input = await ctx.ui.input(t("Set {label}", { label: row.label }) + zero, String(snapshot.provenance.get(rowPath.join("."))?.value ?? min));
	if (input === undefined) return;
	// Full-string decimal validation: rejects 1.5, 1x, negatives,
	// infinity, and unsafe integers alike.
	const value = input.trim();
	if (!/^[0-9]+$/.test(value) || !Number.isSafeInteger(Number(value)) || Number(value) < min) {
		ctx.ui.notify(t("{label} must be an integer >= {min} (e.g. {min}, {next}, {after})", { label: row.label, min, next: min + 1, after: min + 2 }), "warning");
		return;
	}
	// Oracle attempt cap is bounded at 3 by the settings parser.
	if (row.path?.[0] === "oracle" && Number(value) > 3) {
		ctx.ui.notify(t("{label} must be an integer between 1 and 3", { label: row.label }), "warning");
		return;
	}
	apply(scope, { op: "set", path: rowPath, value: Number(value) });
}

async function editChoiceRow(edit: RowEdit): Promise<void> {
	const { ctx, row, scope, rowPath, hasLocalOverride, apply } = edit;
	const inheritLabel = inheritLabelFor(scope);
	const cancel = t("Cancel");
	const choices = row.choices ?? [];
	const actions = choices.map((choice) => t("Use {choice} ({scope})", { scope: scopeName(scope), choice }));
	if (hasLocalOverride) actions.push(inheritLabel);
	actions.push(cancel);
	const action = await ctx.ui.select(rowTitle(row, scope), actions);
	if (!action || action === cancel) return;
	if (action === inheritLabel) {
		apply(scope, { op: "unset", path: rowPath });
		return;
	}
	const value = choices[actions.indexOf(action)];
	if (value === NO_PROFILE) apply(scope, { op: "unset", path: rowPath });
	else if (value !== undefined) apply(scope, { op: "set", path: rowPath, value });
}

/** Lists the verify commands and, for a project list you have not trusted yet, offers to trust it. */
async function editVerifyRow({ ctx }: RowEdit): Promise<void> {
	const list = settingsVerify(ctx.cwd);
	if (!list) return;
	const trust = t("Trust these commands for this project");
	const title = t("verify commands from the {from} settings ({state})", { from: list.from, state: list.trusted ? t("trusted") : t("not trusted") }) + `\n${list.commands.join("\n")}`;
	if (list.trusted) { ctx.ui.notify(title, "info"); return; }
	if (await ctx.ui.select(title, [trust, t("Cancel")]) === trust) trustVerifyCommand(ctx.cwd, undefined, message => ctx.ui.notify(message, "info"));
}

async function editThinkingRow(edit: RowEdit): Promise<void> {
	const { ctx, row, scope, snapshot, rowPath, hasLocalOverride, apply } = edit;
	const current = valueAtPath(snapshot.value, rowPath);
	const levels = thinkingLevelChoices(typeof current === "string" ? current : undefined);
	const picked = await ctx.ui.select(t("Set {label} ({scope})", { label: row.label, scope: scopeName(scope) }), levels);
	if (!picked) return;
	const choice = picked.trim().replace(/^✓\s+/, "");
	if (choice === "(default)") {
		if (hasLocalOverride) apply(scope, { op: "unset", path: rowPath });
		return;
	}
	if (!(AUDITOR_THINKING_LEVELS as readonly string[]).includes(choice)) {
		ctx.ui.notify(t("thinking_level must be one of: {levels} (or \"(default)\")", { levels: AUDITOR_THINKING_LEVELS.join(", ") }), "warning");
		return;
	}
	apply(scope, { op: "set", path: rowPath, value: choice });
}

/**
 * Model selector rows (provider, model): searchable model picker with
 * explicit inherit/default handling. Auditor rows apply provider+model at the
 * flat paths; the Oracle row writes oracle.provider/oracle.model.
 */
async function editModelRow(edit: RowEdit): Promise<void> {
	const { ctx, row, scope, snapshot, localLayer, apply } = edit;
	const pairPrefix = row.path?.[0] === "oracle" ? ["oracle"] : [];
	const configuredBase = pairPrefix.length > 0
		? [snapshot.value.oracle?.provider, snapshot.value.oracle?.model].filter(Boolean).join("/")
		: configuredAuditorModelKey(snapshot.value as GoalSettings);
	const configured = configuredBase || undefined;
	const session = ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined;
	const choices = buildAuditorModelChoices(ctx.modelRegistry.getAvailable(), configured, session);
	const filter = await ctx.ui.input(t("Filter models (provider/id/name; blank = all)"), "");
	if (filter === undefined) return;
	const filtered = filterAuditorModelChoices(choices, filter);
	const picked = await ctx.ui.select(row.label, filtered.map((choice: AuditorChoice) => choice.label));
	if (!picked) return;
	const choice = filtered.find((candidate: AuditorChoice) => candidate.label === picked);
	if (!choice) return;
	if (choice.kind === "default") {
		for (const path of rowPaths(row)) {
			if (valueAtPath(localLayer, path) !== undefined) apply(scope, { op: "unset", path });
		}
		return;
	}
	let providerValue: string;
	let modelValue: string;
	if (choice.kind === "manual") {
		const input = await ctx.ui.input(t("Set {label}", { label: row.label }), configured ?? "provider/model");
		if (input === undefined) return;
		const parsed = parseManualAuditorModel(input);
		if ("error" in parsed) {
			ctx.ui.notify(parsed.error, "warning");
			return;
		}
		providerValue = parsed.provider;
		modelValue = parsed.model;
	} else {
		providerValue = choice.provider;
		modelValue = choice.model;
	}
	if (apply(scope, { op: "set", path: [...pairPrefix, "provider"], value: providerValue })) {
		apply(scope, { op: "set", path: [...pairPrefix, "model"], value: modelValue });
	}
}

const ROW_EDITORS: Record<SettingRow["kind"], (edit: RowEdit) => Promise<void>> = {
	boolean: editBooleanRow,
	positiveInteger: editIntegerRow,
	thinking: editThinkingRow,
	modelSelector: editModelRow,
	choice: editChoiceRow,
	verify: editVerifyRow,
};

/** What the settings menu reads from the session, on top of what the controls dialog needs. */
export type SettingsMenuCore = GoalControlsCore & GoalToolProfile & StateSlice<"tasksEnabled"> & SchedulerSlice<"refreshSettings">;

export async function handleSettingsMenu(core: SettingsMenuCore, ctx: ExtensionContext): Promise<void> {
	if (!ctx.hasUI) {
		// Headless: read-only report of both layer paths.
		ctx.ui.notify(
			t("Settings — project file: {project}\nGlobal file: {global}", { project: goalSettingsPath(ctx.cwd), global: goalGlobalSettingsPath() }),
			"info",
		);
		return;
	}

	const applyMutation = (scope: SettingsScope, mutation: SettingsMutation): boolean => {
		try {
			changeGoalSetting(core, ctx, scope, mutation);
			return true;
		} catch (err) {
			ctx.ui.notify(t("Settings change failed: {message}", { message: err instanceof Error ? err.message : String(err) }), "warning");
			return false;
		}
	};

	core.state.enterModal();
	try {
		let scope: SettingsScope = "project";
		let advanced = false;
		const done = t("Done");
		const controls = t("Commands, keys and pause order…");
		while (true) {
			const snapshot = loadSettingsSnapshot(ctx.cwd);
			const rows = settingRows({ ...snapshot.value, profiles: { ...snapshot.global.layer.profiles, ...snapshot.project.layer.profiles } });
			const localLayer = snapshot[scope].layer as Record<string, unknown>;
			const scopeOption = scope === "project" ? t("Saving for: this project (select to switch)") : t("Saving for: all projects (select to switch)");
			const options: string[] = [scopeOption];
			const rowByOption = new Map<string, SettingRow>();
			let lastSection: string | null = null;
			for (const row of rows) {
				if (row.advanced && !advanced) continue;
				if (row.section !== lastSection) {
					options.push(`─── ${row.section} ───`);
					lastSection = row.section;
				}
				const source = envOverrideFor(row.key as keyof GoalSettings) ? t("(environment; read-only)") : sourceLabel(snapshot, scope, row);
				const line = `  ${row.label}: ${settingsValue(snapshot.value, row)}${source ? ` ${source}` : ""}`;
				rowByOption.set(line, row);
				options.push(line);
			}
			const changed = rows.filter(row => row.advanced && isChanged(snapshot, row)).length;
			const toggle = advanced ? t("Hide advanced settings") : changed ? t("Show advanced settings ({n} changed)…", { n: changed }) : t("Show advanced settings…");
			options.push("───", toggle, controls, done);
			const selected = await ctx.ui.select(t("Goal settings"), options);
			if (!selected || selected === done) break;
			if (selected === controls) { if (await showGoalControls(core, ctx, scope)) return; continue; }
			if (selected === toggle) { advanced = !advanced; continue; }
			if (selected === scopeOption) {
				scope = scope === "project" ? "global" : "project";
				continue;
			}
			const row = rowByOption.get(selected);
			if (!row) continue; // headers are not rows
			const envVar = envOverrideFor(row.key as keyof GoalSettings);
			if (envVar) {
				ctx.ui.notify(t("{label} is read-only: overridden by the {envVar} env var.", { label: row.label, envVar }), "warning");
				continue;
			}
			const paths = rowPaths(row);
			await ROW_EDITORS[row.kind]({
				ctx, row, scope, snapshot, localLayer, rowPath: paths[0]!,
				hasLocalOverride: paths.some(path => valueAtPath(localLayer, path) !== undefined),
				apply: applyMutation,
			});
		}
	} finally {
		core.state.exitModal();
	}
}

/** `/goal-settings profile <name>`: switch to a profile, in the file that defines it. */
export function switchProfile(core: SettingsMenuCore, ctx: ExtensionContext, name: string): void {
	const { global, project } = loadSettingsSnapshot(ctx.cwd);
	const scope: SettingsScope | undefined = project.layer.profiles?.[name] ? "project" : global.layer.profiles?.[name] ? "global" : undefined;
	if (!scope) {
		ctx.ui.notify(t("No profile named {name}. Profiles: {names}", { name, names: Object.keys({ ...global.layer.profiles, ...project.layer.profiles }).join(", ") || t("none") }), "warning");
		return;
	}
	// A project that names its own profile would win over a global switch.
	if (scope === "global" && project.layer.profile) changeGoalSetting(core, ctx, "project", { op: "unset", path: ["profile"] });
	changeGoalSetting(core, ctx, scope, { op: "set", path: ["profile"], value: name });
	ctx.ui.notify(t("Profile: {name}", { name }), "info");
}
