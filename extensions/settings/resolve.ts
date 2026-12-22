/**
 * Layered settings resolution.
 *
 *     environment > profile > project layer > global layer > defaults
 *
 * Merges the two cached layers and the PI_GOAL_* environment into one
 * snapshot with per-leaf provenance, and reports it for /goal-status.
 */

import { t } from "../i18n/index.ts";
import { userModuleStatus } from "../goal-user-module.ts";
import { GOAL_COMMANDS, GOAL_KEY_ACTIONS, type GoalKeybinding } from "../goal-controls.ts";
import { otherMachines, resolveCommands, resolveLeaf, type ResolvedSetting } from "../goal-startup.ts";
import { PI_GOAL_SETTINGS_FILE_ENV, goalGlobalSettingsPath, goalSettingsPath, readSettingsLayer, type SettingsLayerRead } from "./files.ts";
import {
	DEFAULT_NETWORK_RECOVERY_MAX_DELAY_MS, asBool, asNonNegativeInt, formatGoalKeybinding,
	DASHBOARD_ROW_KEYS, type GoalDashboardSettings, type GoalInstructionsSettings, type GoalKeybindings, type GoalNetworkRecoverySettingsLayer, type GoalOracleSettingsLayer, type GoalSettings,
	type GoalSettingsLayer, type SettingsDiagnostic,
} from "./schema.ts";

// ── resolution with provenance ──────────────────────────────────────────────

export interface SettingsSnapshot {
	global: SettingsLayerRead;
	project: SettingsLayerRead;
	value: GoalSettings;
	provenance: Map<string, ResolvedSetting<unknown>>;
	diagnostics: SettingsDiagnostic[];
}

/**
 * Resolve both layers + env into one snapshot with per-leaf provenance.
 * Nested keybindings resolve leaf-by-leaf from the SPARSE layers.
 */
const resolutionEnvKeys = ["PI_GOAL_ROOT", "PI_GOAL_LOCALE", "PI_GOAL_DISABLE_TASKS", "PI_GOAL_DISABLE_CONTRACTS", "PI_GOAL_OBJECTIVE_MAX_CHARS", "PI_GOAL_NETWORK_RECOVERY_MAX_ATTEMPTS", "PI_GOAL_NETWORK_RECOVERY_MAX_DELAY_MS"] as const;
const resolvedSettingsCache: Array<{global: SettingsLayerRead; project: SettingsLayerRead; environment: Array<string | undefined>; snapshot: SettingsSnapshot}> = [];

function resolvedSettingsSnapshot(cwd: string, env: NodeJS.ProcessEnv): SettingsSnapshot {
	const globalPath = goalGlobalSettingsPath(env, undefined, cwd);
	const projectPath = goalSettingsPath(cwd, env);
	const global = readSettingsLayer(globalPath, "global");
	const project = readSettingsLayer(projectPath, "project");
	for (const cached of resolvedSettingsCache) {
		if (cached.global === global && cached.project === project && resolutionEnvKeys.every((key, i) => env[key] === cached.environment[i])) return cached.snapshot;
	}

	const provenance = new Map<string, ResolvedSetting<unknown>>();
	// The profile is named by the project, else the global file, and comes from the project's own copy when it has one.
	const profile = project.layer.profile ?? global.layer.profile;
	if (profile) provenance.set("profile", { value: profile, source: project.layer.profile ? "project" : "global" });
	const profileLayer: GoalSettingsLayer = (profile && (project.layer.profiles?.[profile] ?? global.layer.profiles?.[profile])) || {};
	const resolve = <T>(key: string, get: (layer: GoalSettingsLayer) => T | undefined, defaultValue: T, envVar?: string, envValue?: T): T => {
		const resolved = resolveLeaf<T>({ envValue, envVar, profileValue: get(profileLayer), projectValue: get(project.layer), globalValue: get(global.layer), defaultValue });
		provenance.set(key, resolved as ResolvedSetting<unknown>);
		return resolved.value;
	};
	const top = <K extends keyof GoalSettingsLayer>(key: K, defaultValue: GoalSettingsLayer[K], envVar?: string, envValue?: GoalSettingsLayer[K]) =>
		resolve(key, layer => layer[key], defaultValue, envVar, envValue);
	const oracle = <K extends keyof GoalOracleSettingsLayer>(key: K, defaultValue: GoalOracleSettingsLayer[K]) =>
		resolve(`oracle.${key}`, layer => layer.oracle?.[key], defaultValue);
	const networkRecovery = <K extends keyof GoalNetworkRecoverySettingsLayer>(key: K, envVar: string) =>
		resolve(`networkRecovery.${key}`, layer => layer.networkRecovery?.[key], key === "maxAttempts" ? 0 : DEFAULT_NETWORK_RECOVERY_MAX_DELAY_MS, envVar, asNonNegativeInt(env[envVar]));

	const provider = top("provider", undefined);
	const model = top("model", undefined);
	const thinkingLevel = top("thinkingLevel", undefined);
	const oracleProvider = oracle("provider", undefined);
	const oracleModel = oracle("model", undefined);
	const oracleThinkingLevel = oracle("thinkingLevel", undefined);

	const keybindings = { dashboard: {} } as unknown as GoalKeybindings;
	for (const action of GOAL_KEY_ACTIONS) {
		const get = (layer: GoalSettingsLayer): GoalKeybinding | undefined => {
			let cursor: unknown = layer;
			for (const key of action.path) cursor = (cursor as Record<string, unknown> | undefined)?.[key];
			return cursor as GoalKeybinding | undefined;
		};
		const resolved = resolve(action.path.join("."), get, action.defaults);
		let target = keybindings as unknown as Record<string, unknown>;
		const configured = get(project.layer) !== undefined || get(global.layer) !== undefined;
		// Keep the ordinary, uncustomized settings fast path as small as before.
		if (!configured && !(action.path[1] === "dashboard" && ["toggleExpand", "scrollUp", "scrollDown"].includes(action.path[2]!))) continue;
		for (const segment of action.path.slice(1, -1)) target = (target[segment] ??= {}) as Record<string, unknown>;
		target[action.path.at(-1)!] = resolved;
	}
	const commands = resolveCommands(project.layer.commands, global.layer.commands, id => resolve(`commands.${id}`, layer => layer.commands?.[id], [id]));

	// Only configured leaves are kept, so an uncustomized setup carries no dashboard object.
	const dashboard: GoalDashboardSettings = {};
	const dashboardLeaf = <K extends Exclude<keyof GoalDashboardSettings, "rows">>(key: K) => {
		const resolved = resolve(`dashboard.${key}`, layer => layer.dashboard?.[key], undefined as GoalDashboardSettings[K]);
		if (resolved !== undefined) dashboard[key] = resolved;
	};
	for (const key of ["mode", "borders", "maxTaskRows", "hideCompleted", "style", "pill", "bar", "times", "spacing"] as const) dashboardLeaf(key);
	// colors and markers merge key by key, like rows.
	for (const group of ["colors", "markers"] as const) {
		const names = new Set([global.layer, project.layer, profileLayer].flatMap(layer => Object.keys(layer.dashboard?.[group] ?? {})));
		for (const name of names) {
			const resolved = resolve(`dashboard.${group}.${name}`, layer => (layer.dashboard?.[group] as Record<string, string | undefined> | undefined)?.[name], undefined as string | undefined);
			if (resolved !== undefined) ((dashboard[group] ??= {}) as Record<string, string>)[name] = resolved;
		}
	}
	for (const row of DASHBOARD_ROW_KEYS) {
		const resolved = resolve(`dashboard.rows.${row}`, layer => layer.dashboard?.rows?.[row], undefined as boolean | undefined);
		if (resolved !== undefined) (dashboard.rows ??= {})[row] = resolved;
	}

	// Texts merge key by key (project over global); instructions and module resolve per leaf.
	const texts = { ...global.layer.texts, ...project.layer.texts };
	const instructions: GoalInstructionsSettings = {};
	for (const key of ["goal", "auditor", "draft"] as const) {
		const resolved = resolve(`instructions.${key}`, layer => layer.instructions?.[key], undefined as string | undefined);
		if (resolved) instructions[key] = resolved;
	}
	// Another machine's settings must not load code or write files on Pi Roam's server.
	const elsewhere = otherMachines.has(cwd);
	const userModule = elsewhere ? undefined : top("module", undefined);
	const used = (key: keyof GoalSettingsLayer) => key in profileLayer || key in project.layer || key in global.layer;
	const verify = used("verify") ? top("verify", undefined) : undefined;
	const hooks = used("hooks") ? top("hooks", undefined) : undefined;
	const sinks = used("sinks") && !elsewhere ? top("sinks", undefined) : undefined;
	const schedule: Record<string, unknown> = {};
	if (used("schedule")) for (const key of ["quietHours", "pauseAtBudgetPercent"] as const) {
		const set = resolve(`schedule.${key}`, layer => layer.schedule?.[key], undefined as string | number | undefined);
		if (set !== undefined) schedule[key] = set;
	}

	const value: GoalSettings = {
		disableTasks: top("disableTasks", false, "PI_GOAL_DISABLE_TASKS", asBool(env.PI_GOAL_DISABLE_TASKS)),
		disableContracts: top("disableContracts", false, "PI_GOAL_DISABLE_CONTRACTS", asBool(env.PI_GOAL_DISABLE_CONTRACTS)),
		subtaskDepth: top("subtaskDepth", 1),
		...(provider ? { provider } : {}),
		...(model ? { model } : {}),
		...(thinkingLevel ? { thinkingLevel } : {}),
		disabled: top("disabled", false),
		autoSelectSingleGoal: top("autoSelectSingleGoal", false),
		auditorProjectResources: top("auditorProjectResources", false),
		hideUnfocusedBanner: top("hideUnfocusedBanner", false),
		showAutonomousRuns: top("showAutonomousRuns", true),
		showContextUsage: top("showContextUsage", false),
		hideUnfocusedPrompt: top("hideUnfocusedPrompt", false),
		goalsRoot: top("goalsRoot", undefined, "PI_GOAL_ROOT", env.PI_GOAL_ROOT),
		locale: top("locale", undefined, "PI_GOAL_LOCALE", env.PI_GOAL_LOCALE),
		stallTimeoutMinutes: top("stallTimeoutMinutes", 0),
		maxIdleTurns: top("maxIdleTurns", 4),
		maxGoalMinutes: top("maxGoalMinutes", 0),
		auditorTimeoutMinutes: top("auditorTimeoutMinutes", 0),
		auditorMaxToolCalls: top("auditorMaxToolCalls", 0),
		draftStyle: top("draftStyle", "ask"),
		maxAutonomousRuns: top("maxAutonomousRuns", undefined),
		idleContinuationBackoff: top("idleContinuationBackoff", false),
		strictExecutionContract: top("strictExecutionContract", false),
		objectiveMaxChars: top("objectiveMaxChars", 0, "PI_GOAL_OBJECTIVE_MAX_CHARS", asNonNegativeInt(env.PI_GOAL_OBJECTIVE_MAX_CHARS)),
		keybindings,
		...(Object.keys(dashboard).length ? { dashboard } : {}),
		...(Object.keys(texts).length ? { texts } : {}),
		...(Object.keys(instructions).length ? { instructions } : {}),
		...(userModule ? { module: userModule } : {}),
		...(verify ? { verify } : {}),
		...(hooks ? { hooks } : {}),
		...(sinks ? { sinks } : {}),
		...(profile ? { profile } : {}),
		...(Object.keys(schedule).length ? { schedule } : {}),
		...(commands ? { commands } : {}),
		pauseOrder: top("pauseOrder", "together"),
		networkRecovery: {
			maxAttempts: networkRecovery("maxAttempts", "PI_GOAL_NETWORK_RECOVERY_MAX_ATTEMPTS"),
			maxDelayMs: networkRecovery("maxDelayMs", "PI_GOAL_NETWORK_RECOVERY_MAX_DELAY_MS"),
		},
		oracle: {
			enabled: oracle("enabled", false)!,
			...(oracleProvider ? { provider: oracleProvider } : {}),
			...(oracleModel ? { model: oracleModel } : {}),
			...(oracleThinkingLevel ? { thinkingLevel: oracleThinkingLevel } : {}),
			projectResources: oracle("projectResources", false)!,
			maxFailedAttemptsPerBlocker: oracle("maxFailedAttemptsPerBlocker", 2)!,
		},
	};

	const snapshot = {
		global,
		project,
		value,
		provenance,
		diagnostics: [...global.diagnostics, ...project.diagnostics],
	};
	if (resolvedSettingsCache.length >= 16) resolvedSettingsCache.shift();
	resolvedSettingsCache.push({global, project, environment: resolutionEnvKeys.map(key => env[key]), snapshot});
	return snapshot;
}

function copyResolvedSettings(value: GoalSettings): GoalSettings {
	return {...value,
		...(value.keybindings ? {keybindings: Object.keys(value.keybindings).length === 1 && Object.values(value.keybindings.dashboard).every(binding => typeof binding === "string")
			? { dashboard: { ...value.keybindings.dashboard } } : structuredClone(value.keybindings)} : {}),
		...(value.commands ? {commands: structuredClone(value.commands)} : {}),
		...(value.dashboard ? {dashboard: structuredClone(value.dashboard)} : {}),
		...(value.texts ? {texts: {...value.texts}} : {}),
		...(value.instructions ? {instructions: {...value.instructions}} : {}),
		...(value.networkRecovery ? {networkRecovery: {...value.networkRecovery}} : {}),
		...(value.oracle ? {oracle: {...value.oracle}} : {}),
		...Object.fromEntries((["verify", "hooks", "sinks", "schedule", "module"] as const).flatMap(key => value[key] && typeof value[key] === "object" ? [[key, structuredClone(value[key])]] : [])),
	};
}

/** Return caller-owned resolved values and provenance; cached layer reads keep their existing contract. */
export function loadSettingsSnapshot(cwd: string, env: NodeJS.ProcessEnv = process.env): SettingsSnapshot {
	const snapshot = resolvedSettingsSnapshot(cwd, env);
	return {...snapshot, value: copyResolvedSettings(snapshot.value), provenance: new Map(Array.from(snapshot.provenance, ([key, value]) => [key, {...value, value: Array.isArray(value.value) ? [...value.value] : value.value}])), diagnostics: [...snapshot.diagnostics]};
}

/**
 * Load settings with layered resolution:
 * environment > project > global > defaults.
 */
export function loadGoalSettings(cwd: string, env: NodeJS.ProcessEnv = process.env): GoalSettings {
	return copyResolvedSettings(resolvedSettingsSnapshot(cwd, env).value);
}

// ── reporting ───────────────────────────────────────────────────────────────

/**
 * E2: which env var (if any) overrides a settings key's effective value.
 */
export function envOverrideFor(key: keyof GoalSettings | "settingsFile", env: NodeJS.ProcessEnv = process.env): string | null {
	if (key === "goalsRoot" && env.PI_GOAL_ROOT !== undefined) return "PI_GOAL_ROOT";
	if (key === "locale" && env.PI_GOAL_LOCALE !== undefined) return "PI_GOAL_LOCALE";
	if (key === "disableTasks" && env.PI_GOAL_DISABLE_TASKS !== undefined) return "PI_GOAL_DISABLE_TASKS";
	if (key === "disableContracts" && env.PI_GOAL_DISABLE_CONTRACTS !== undefined) return "PI_GOAL_DISABLE_CONTRACTS";
	if (key === "objectiveMaxChars" && env.PI_GOAL_OBJECTIVE_MAX_CHARS !== undefined) return "PI_GOAL_OBJECTIVE_MAX_CHARS";
	if (key === "networkRecovery") {
		if (env.PI_GOAL_NETWORK_RECOVERY_MAX_ATTEMPTS !== undefined) return "PI_GOAL_NETWORK_RECOVERY_MAX_ATTEMPTS";
		if (env.PI_GOAL_NETWORK_RECOVERY_MAX_DELAY_MS !== undefined) return "PI_GOAL_NETWORK_RECOVERY_MAX_DELAY_MS";
	}
	if (key === "settingsFile" && env[PI_GOAL_SETTINGS_FILE_ENV] !== undefined) return PI_GOAL_SETTINGS_FILE_ENV;
	return null;
}

/**
 * E2: effective-settings report with per-leaf provenance
 * (environment > project > global > default), surfaced by /goal-status.
 */
export function effectiveSettingsReport(cwd: string, env: NodeJS.ProcessEnv = process.env): string[] {
	const snapshot = loadSettingsSnapshot(cwd, env);
	const lines = [t("Settings (provenance):")];
	const rows: Array<{ key: string; label: string; format: () => string }> = [
		{ key: "autoSelectSingleGoal", label: "autoSelectSingleGoal", format: () => String(snapshot.value.autoSelectSingleGoal) },
		{ key: "disableContracts", label: "disableContracts", format: () => String(snapshot.value.disableContracts) },
		{ key: "disableTasks", label: "disableTasks", format: () => String(snapshot.value.disableTasks) },
		{ key: "subtaskDepth", label: "subtaskDepth", format: () => String(snapshot.value.subtaskDepth) },
		{ key: "disabled", label: t("auditor disabled"), format: () => String(snapshot.value.disabled) },
		{ key: "provider", label: "provider", format: () => snapshot.value.provider ?? t("(default)") },
		{ key: "model", label: "model", format: () => snapshot.value.model ?? t("(default)") },
		{ key: "thinkingLevel", label: "thinking_level", format: () => snapshot.value.thinkingLevel ?? t("(default)") },
		{ key: "auditorProjectResources", label: t("auditor project resources"), format: () => String(snapshot.value.auditorProjectResources) },
		{ key: "hideUnfocusedBanner", label: t("hide unfocused banner"), format: () => String(snapshot.value.hideUnfocusedBanner) },
		{ key: "showAutonomousRuns", label: t("show autonomous runs line"), format: () => String(snapshot.value.showAutonomousRuns) },
		{ key: "showContextUsage", label: t("show context usage line"), format: () => String(snapshot.value.showContextUsage) },
		{ key: "goalsRoot", label: t("goals root (reload to change)"), format: () => snapshot.value.goalsRoot ?? ".pi/goals" },
		{ key: "locale", label: t("language"), format: () => snapshot.value.locale ?? t("en (default)") },
		{ key: "hideUnfocusedPrompt", label: t("hide unfocused prompt"), format: () => String(snapshot.value.hideUnfocusedPrompt) },
		{ key: "idleContinuationBackoff", label: t("slow repeated idle replies (opt-in)"), format: () => String(snapshot.value.idleContinuationBackoff) },
		{ key: "strictExecutionContract", label: t("explicit execution contracts (opt-in)"), format: () => String(snapshot.value.strictExecutionContract) },
		{ key: "maxAutonomousRuns", label: t("autonomous run allowance"), format: () => snapshot.value.maxAutonomousRuns === 0 ? t("0 (disabled)") : String(snapshot.value.maxAutonomousRuns ?? t("unlimited (default)")) },
		{ key: "stallTimeoutMinutes", label: t("stall timeout (minutes)"), format: () => String(snapshot.value.stallTimeoutMinutes) },
		{ key: "maxIdleTurns", label: t("pause after idle turns (0 = never)"), format: () => String(snapshot.value.maxIdleTurns) },
		{ key: "maxGoalMinutes", label: t("goal time limit (minutes, 0 = none)"), format: () => String(snapshot.value.maxGoalMinutes) },
		{ key: "auditorTimeoutMinutes", label: t("audit time limit (minutes, 0 = none)"), format: () => String(snapshot.value.auditorTimeoutMinutes) },
		{ key: "auditorMaxToolCalls", label: t("audit tool call limit (0 = none)"), format: () => String(snapshot.value.auditorMaxToolCalls) },
		{ key: "draftStyle", label: t("draft style"), format: () => String(snapshot.value.draftStyle) },
		{ key: "objectiveMaxChars", label: t("max objective length (0 = none)"), format: () => String(snapshot.value.objectiveMaxChars) },
		{ key: "networkRecovery", label: t("network recovery attempts (0 = unbounded)"), format: () => String(snapshot.value.networkRecovery?.maxAttempts ?? 0) },
		{ key: "networkRecovery", label: t("network recovery max delay (ms)"), format: () => String(snapshot.value.networkRecovery?.maxDelayMs ?? DEFAULT_NETWORK_RECOVERY_MAX_DELAY_MS) },
		{ key: "pauseOrder", label: t("pause order"), format: () => snapshot.value.pauseOrder ?? "together" },
		{ key: "keybindings", label: t("dashboard keybindings"), format: () => `${snapshot.value.keybindings!.dashboard.toggleExpand}, ${snapshot.value.keybindings!.dashboard.scrollUp}, ${snapshot.value.keybindings!.dashboard.scrollDown}` },
	];
	for (const row of rows) {
		const resolved = snapshot.provenance.get(row.key);
		let source: string;
		if (resolved?.source === "environment") source = t("env ({envVar})", { envVar: String(resolved.envVar) });
		else source = resolved?.source ?? "default";
		lines.push(`  ${row.label}: ${row.format()} (${source})`);
	}
	for (const [id] of GOAL_COMMANDS) {
		const entry = snapshot.provenance.get(`commands.${id}`);
		const routes = (entry?.value as string[] | undefined) ?? [];
		lines.push(`  ${id}: ${routes.map(route => `/${route}`).join(", ") || t("disabled")} (${entry?.source ?? "default"})`);
	}
	for (const action of GOAL_KEY_ACTIONS) {
		const source = snapshot.provenance.get(action.path.join("."));
		lines.push(`  ${action.label}: ${formatGoalKeybinding(source?.value as GoalKeybinding)} (${source?.source ?? "default"})`);
	}
	for (const [key, entry] of snapshot.provenance) {
		if (key.startsWith("dashboard.") && entry.source !== "default") lines.push(`  ${key}: ${String(entry.value)} (${entry.source})`);
	}
	const moduleLine = userModuleStatus(snapshot.value.module);
	if (moduleLine) lines.push(`  module: ${moduleLine}`);
	lines.push(`  ${t("project settings file: {path}", { path: snapshot.project.path })}`);
	lines.push(`  ${t("global settings file: {path}", { path: snapshot.global.path })}`);
	const fileOverride = envOverrideFor("settingsFile", env);
	if (fileOverride) lines.push(`  ${t("(settings file overridden by {name})", { name: fileOverride })}`);
	return lines;
}
