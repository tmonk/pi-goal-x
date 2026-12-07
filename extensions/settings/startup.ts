/**
 * The settings the extension needs at startup, before any goal exists: the
 * command names, the language and whether the task tools are on. Light on
 * purpose: it loads at startup, so it must not pull in the full settings code.
 * `loadGoalSettings` resolves these three keys with the same functions.
 * Also where the settings files live, and the two small parsers every reader shares.
 *
 *     global:  ${PI_CODING_AGENT_DIR:-~/.pi/agent}/pi-goal-x-settings.json
 *     project: <cwd>/.pi/pi-goal-x-settings.json
 *
 * Overrides: PI_GOAL_GLOBAL_SETTINGS_FILE and PI_GOAL_SETTINGS_FILE.
 */

import * as fs from "node:fs";
import { GOAL_COMMANDS, parseCommandPaths, type GoalCommands } from "../goal-command-table.ts";
import * as os from "node:os";
import * as path from "node:path";

export function asNonEmptyString(value: unknown): string | undefined {
	return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function asBool(value: unknown): boolean | undefined {
	if (value === true || value === "true") return true;
	if (value === false || value === "false") return false;
	return undefined;
}

export const PI_GOAL_SETTINGS_FILE_ENV = "PI_GOAL_SETTINGS_FILE";
const PI_GOAL_GLOBAL_SETTINGS_FILE_ENV = "PI_GOAL_GLOBAL_SETTINGS_FILE";

/** Resolve the pi agent dir honoring PI_CODING_AGENT_DIR (absolute or ~-relative to homeDir). */
export function resolveAgentDir(env: NodeJS.ProcessEnv = process.env, homeDir: string = os.homedir()): string {
	const override = asNonEmptyString(env.PI_CODING_AGENT_DIR);
	if (override) {
		return path.isAbsolute(override) ? path.normalize(override) : path.resolve(homeDir, override);
	}
	return path.join(homeDir, ".pi", "agent");
}

/**
 * Global settings path: PI_GOAL_GLOBAL_SETTINGS_FILE if set (absolute or
 * relative to homeDir), else <agentDir>/pi-goal-x-settings.json.
 */
export function goalGlobalSettingsPath(env: NodeJS.ProcessEnv = process.env, homeDir: string = os.homedir()): string {
	const override = asNonEmptyString(env[PI_GOAL_GLOBAL_SETTINGS_FILE_ENV]);
	if (override) {
		return path.isAbsolute(override) ? path.normalize(override) : path.resolve(homeDir, override);
	}
	return path.join(resolveAgentDir(env, homeDir), "pi-goal-x-settings.json");
}

/**
 * Project settings path: PI_GOAL_SETTINGS_FILE if set (absolute or relative
 * to cwd), else <cwd>/.pi/pi-goal-x-settings.json.
 */
export function goalSettingsPath(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
	const override = asNonEmptyString(env[PI_GOAL_SETTINGS_FILE_ENV]);
	if (override) {
		return path.isAbsolute(override) ? override : path.join(cwd, override);
	}
	return path.join(cwd, ".pi", "pi-goal-x-settings.json");
}


type SettingsSource = "environment" | "project" | "global" | "default";

export interface ResolvedSetting<T> {
	value: T;
	source: SettingsSource;
	envVar?: string;
}

/** environment > project > global > default. */
export function resolveLeaf<T>(args: {
	envValue?: T;
	projectValue?: T;
	globalValue?: T;
	defaultValue: T;
	envVar?: string;
}): ResolvedSetting<T> {
	if (args.envValue !== undefined) {
		return { value: args.envValue, source: "environment", envVar: args.envVar };
	}
	if (args.projectValue !== undefined) return { value: args.projectValue, source: "project" };
	if (args.globalValue !== undefined) return { value: args.globalValue, source: "global" };
	return { value: args.defaultValue, source: "default" };
}

/** Reports one problem while parsing a layer. */
type Fail = (code: "unknown_key" | "invalid_value" | "invalid_nested_key", message: string, settingPath?: string) => void;

/** The `commands` object of one settings layer: valid entries only, undefined when it is not an object. */
export function parseCommandsLayer(value: unknown, fail: Fail): GoalCommands | undefined {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		fail("invalid_nested_key", "commands must be an object", "commands");
		return undefined;
	}
	const commands: GoalCommands = {};
	for (const [id, routes] of Object.entries(value)) {
		if (!GOAL_COMMANDS.some(([action]) => action === id)) { fail("unknown_key", `unknown command action: ${id}`, `commands.${id}`); continue; }
		const parsed = parseCommandPaths(routes);
		if (!parsed) fail("invalid_value", "Expected an array of command paths, or [] to disable", `commands.${id}`);
		else commands[id as keyof GoalCommands] = parsed;
	}
	return commands;
}

/** The effective `commands` setting: each action from the project, else the global file, else its own name. Undefined when neither file sets any. */
export function resolveCommands(project: GoalCommands | undefined, global: GoalCommands | undefined, resolveOne: (id: keyof GoalCommands) => string[]): GoalCommands | undefined {
	const commands: GoalCommands = {};
	for (const [id] of GOAL_COMMANDS) commands[id] = resolveOne(id);
	return Object.keys(global ?? {}).length || Object.keys(project ?? {}).length ? commands : undefined;
}

function readRawLayer(file: string): Record<string, unknown> {
	try {
		const parsed: unknown = JSON.parse(fs.readFileSync(file, "utf8"));
		return parsed && typeof parsed === "object" && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
	} catch {
		return {};
	}
}

export interface StartupSettings {
	commands: GoalCommands | undefined;
	locale: string | undefined;
	disableTasks: boolean;
	/** The goals folder is configured, so it is not the default `.pi/goals`. */
	customGoalsRoot: boolean;
}

export function startupSettings(cwd: string, env: NodeJS.ProcessEnv = process.env): StartupSettings {
	const global = readRawLayer(goalGlobalSettingsPath(env));
	const project = readRawLayer(goalSettingsPath(cwd, env));
	const layerCommands = (raw: Record<string, unknown>) => "commands" in raw ? parseCommandsLayer(raw.commands, () => {}) : undefined;
	const globalCommands = layerCommands(global);
	const projectCommands = layerCommands(project);
	const locale = (raw: Record<string, unknown>) => typeof raw.locale === "string" && raw.locale.trim() ? raw.locale.trim() : undefined;
	return {
		commands: resolveCommands(projectCommands, globalCommands, id =>
			resolveLeaf({ projectValue: projectCommands?.[id], globalValue: globalCommands?.[id], defaultValue: [id] }).value),
		locale: resolveLeaf({ envValue: env.PI_GOAL_LOCALE, projectValue: locale(project), globalValue: locale(global), defaultValue: undefined }).value,
		disableTasks: resolveLeaf({ envValue: asBool(env.PI_GOAL_DISABLE_TASKS), projectValue: asBool(project.disableTasks), globalValue: asBool(global.disableTasks), defaultValue: false }).value,
		customGoalsRoot: env.PI_GOAL_ROOT !== undefined || "goalsRoot" in project || "goalsRoot" in global,
	};
}
