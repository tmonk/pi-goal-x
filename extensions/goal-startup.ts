/**
 * Names and small checks that are needed at startup: the session entry types,
 * the host events, the goal tools and their profile, the host RPC transport,
 * the active goal file name, the delegated-session check, and the few settings
 * read at startup (the command names, the language, whether tasks are on). Light on purpose:
 * it loads before anything else of ours, and one file costs less to load than
 * several.
 */

import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { GOAL_COMMANDS, parseCommandPaths, type GoalCommands } from "./goal-command-table.ts";

let last: Promise<unknown> = Promise.resolve();
/** pi hands a second importer a half built file. */
export function inTurn<T>(load: () => Promise<T>): Promise<T> {
	const next = last.then(load);
	last = next.catch(() => {});
	return next;
}

/** The custom entry and message types this extension writes to the session. */
export const STATE_ENTRY = "pi-goal-state";
export const FOCUS_ENTRY = "pi-goal-focus";
export const GOAL_EVENT_ENTRY = "pi-goal-event";
export const GOAL_AUDIT_ENTRY = "pi-goal-audit-event";

/** The host events the extension listens to. The shell registers each at startup; the engine checks it has a handler for each. */
export const GOAL_EVENT_NAMES = [
	"before_provider_request",
	"context_with_system",
	"agent_start",
	"message_start",
	"turn_start",
	"tool_call",
	"tool_execution_end",
	"turn_end",
	"message_end",
	"session_start",
	"session_before_compact",
	"session_compact",
	"session_compact_failed",
	"session_tree",
	"before_agent_start",
	"agent_end",
	"agent_settled",
	"session_shutdown",
] as const;

export type GoalEventName = typeof GOAL_EVENT_NAMES[number];

/** Other extensions report background work with this event. */
export const GOAL_BUSY_EVENT = "pi-goal:busy";

/** pi-subagents marks fresh, forked, resumed and nested worker processes. */
export function isDelegatedGoalSession(env: Record<string, string | undefined> = process.env): boolean {
	const depth = Number(env.PI_SUBAGENT_DEPTH);
	return env.PI_SUBAGENT_CHILD === "1" || (Number.isFinite(depth) && depth > 0);
}

export const ACTIVE_NAME = /^active_goal_.*\.md$/;

/** True for the base name of an active goal file. */
export function isActiveGoalFileName(name: string): boolean {
	return ACTIVE_NAME.test(name);
}

export function truncateText(value: string, max = 120): string {
	const oneLine = value.replace(/\s+/g, " ").trim();
	return oneLine.length > max ? `${oneLine.slice(0, max - 3)}...` : oneLine;
}

// ── tools ──

export const CREATE_GOAL_TOOL_NAME = "create_goal";
export const GET_GOAL_TOOL_NAME = "get_goal";
export const UPDATE_GOAL_TOOL_NAME = "update_goal";
export const SET_GOAL_TASKS_TOOL_NAME = "set_goal_tasks";
export const UPDATE_GOAL_TASK_TOOL_NAME = "update_goal_task";
export const QUESTIONNAIRE_TOOL_NAME = "goal_questionnaire";
export const PROPOSE_DRAFT_TOOL_NAME = "propose_goal_draft";

/** The stable core model surface: three tools, installed without phase-dependent sync. */
export const CORE_GOAL_TOOL_NAMES = [CREATE_GOAL_TOOL_NAME, GET_GOAL_TOOL_NAME, UPDATE_GOAL_TOOL_NAME] as const;

/** The two consolidated task tools advertised when tasks are enabled. */
export const TASK_TOOL_NAMES = [SET_GOAL_TASKS_TOOL_NAME, UPDATE_GOAL_TASK_TOOL_NAME] as const;

/** Fixed task-enabled profile: all five registered goal tools. */
export const FIVE_GOAL_TOOLS = [...CORE_GOAL_TOOL_NAMES, ...TASK_TOOL_NAMES] as const;

/** Drafting tools. Always advertised; they refuse calls when no draft is active. */
export const DRAFTING_GOAL_TOOLS = [
	QUESTIONNAIRE_TOOL_NAME,
	PROPOSE_DRAFT_TOOL_NAME,
] as const;

/** Every goal tool this extension registers (used by installGoalToolProfile). */
export const ALL_REGISTERED_GOAL_TOOLS = [...FIVE_GOAL_TOOLS, ...DRAFTING_GOAL_TOOLS] as const;

/**
 * Legacy work-tool classification plus the common host work tools. Scheduling
 * does not require membership: idle pacing uses the narrower progress set.
 */
export const GOAL_WORK_TOOL_NAMES = [
	UPDATE_GOAL_TOOL_NAME,
	SET_GOAL_TASKS_TOOL_NAME,
	UPDATE_GOAL_TASK_TOOL_NAME,
	CREATE_GOAL_TOOL_NAME,
	GET_GOAL_TOOL_NAME,
	"write",
	"edit",
	"bash",
	"read",
	"grep",
	"find",
	"ls",
] as const;

/**
 * The subset of GOAL_WORK_TOOL_NAMES that indicates actual progress (excludes
 * read-only surface tools such as get_goal and create_goal).
 */
export const GOAL_PROGRESS_TOOL_NAMES = [
	UPDATE_GOAL_TOOL_NAME,
	UPDATE_GOAL_TASK_TOOL_NAME,
	"write",
	"edit",
	"bash",
	"read",
	"grep",
	"find",
	"ls",
] as const;

/** Tools the model may still call on a stopped turn (state reads only). */
export const POST_STOP_ALLOWED_TOOLS = ["get_goal"] as const;

/**
 * The goal tools to advertise. The tool list is the start of the cached prompt,
 * so it depends only on the disableTasks setting, never on goal or draft state.
 * Each tool rejects calls that are wrong for the current state.
 */
export function applicableGoalTools(tasksEnabled: boolean): string[] {
	return [...(tasksEnabled ? FIVE_GOAL_TOOLS : CORE_GOAL_TOOL_NAMES), ...DRAFTING_GOAL_TOOLS];
}

/**
 * Advertises the goal tools. Only the disableTasks setting changes the list;
 * goal status, focus and drafting never do, so the cached prompt prefix
 * survives them. Host tools are left alone, and nothing is set when the list is
 * already right. False when the host refused.
 */
export function installToolProfile(pi: Pick<ExtensionAPI, "getActiveTools" | "setActiveTools">, tasksEnabled: boolean): boolean {
	try {
		const current = new Set(pi.getActiveTools());
		for (const knownGoalTool of ALL_REGISTERED_GOAL_TOOLS) current.delete(knownGoalTool);
		for (const goalTool of applicableGoalTools(tasksEnabled)) current.add(goalTool);
		const next = [...current].sort();
		const before = [...pi.getActiveTools()].sort();
		if (next.length !== before.length || next.some((name, index) => name !== before[index])) {
			pi.setActiveTools([...current]);
		}
		return true;
	} catch (err) {
		console.error("[pi-goal] installGoalToolProfile error:", err instanceof Error ? err.message : String(err));
		return false;
	}
}

// ── host RPC ──

/**
 * Host RPC transport. Hosts that embed Pi as a process cannot mount the
 * terminal dashboard (Pi's RPC mode drops widget factories), so they ask over
 * Pi's event bus instead. This file is all that loads at startup; the snapshot
 * and action code in `goal-rpc.ts` loads on the first request.
 */
export const GOAL_RPC_REQUEST = "pi-goal:rpc:v1:request";
export const GOAL_RPC_REPLY_PREFIX = "pi-goal:rpc:v1:reply:";

export interface GoalRpcRequest {
	v: 1;
	/** Chosen by the host. The reply goes to `GOAL_RPC_REPLY_PREFIX + requestId`. */
	requestId: string;
	/** The session the host is showing. Only that session's goal is ever served. */
	sessionId: string;
	method: "snapshot" | "settings" | "action";
	params?: Record<string, unknown>;
}

/** Listens for requests. The implementation loads on the first one, and so does the core if it is not there yet. */
export function listenForGoalRpc(events: ExtensionAPI["events"] | undefined, handle: (raw: unknown) => Promise<void>): (() => void) | null {
	return events?.on(GOAL_RPC_REQUEST, (raw) => { void handle(raw).catch(() => {}); }) ?? null;
}

// ── settings read at startup ──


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

/** Pi Roam's copies of folders on other machines: what each stands for, and where that machine's own files are. */
export const otherMachines = new Map<string, { folder: string; agentDir: string; goalsRoot?: string }>();

/** Resolve the pi agent dir honoring PI_CODING_AGENT_DIR (absolute or ~-relative to homeDir). */
export function resolveAgentDir(env: NodeJS.ProcessEnv = process.env, homeDir: string = os.homedir(), cwd = ""): string {
	const other = otherMachines.get(cwd);
	if (other) return other.agentDir;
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
export function goalGlobalSettingsPath(env: NodeJS.ProcessEnv = process.env, homeDir: string = os.homedir(), cwd = ""): string {
	const override = otherMachines.has(cwd) ? undefined : asNonEmptyString(env[PI_GOAL_GLOBAL_SETTINGS_FILE_ENV]);
	if (override) {
		return path.isAbsolute(override) ? path.normalize(override) : path.resolve(homeDir, override);
	}
	return path.join(resolveAgentDir(env, homeDir, cwd), "pi-goal-x-settings.json");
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


type SettingsSource = "environment" | "profile" | "project" | "global" | "default";

export interface ResolvedSetting<T> {
	value: T;
	source: SettingsSource;
	envVar?: string;
}

/** environment > profile > project > global > default. */
export function resolveLeaf<T>(args: {
	envValue?: T;
	profileValue?: T;
	projectValue?: T;
	globalValue?: T;
	defaultValue: T;
	envVar?: string;
}): ResolvedSetting<T> {
	if (args.envValue !== undefined) {
		return { value: args.envValue, source: "environment", envVar: args.envVar };
	}
	if (args.profileValue !== undefined) return { value: args.profileValue, source: "profile" };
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
	const global = readRawLayer(goalGlobalSettingsPath(env, undefined, cwd));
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
