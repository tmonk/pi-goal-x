/**
 * Your own JavaScript module, named by the `module` setting (global settings
 * file only, because it runs code). Every export is optional:
 *
 *   export function dashboard(model, { width, theme, expanded, fit }) { return ["line one"]; }
 *   export function onEvent(event) { ... }   // the same events as pi-goal:event:v1
 *
 * `dashboard` returns the lines to draw, or nothing to keep the built-in
 * dashboard. A module that fails to load or throws never breaks the session:
 * the built-in behaviour is used and the problem shows in /goal-status.
 */
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { resolveAgentDir } from "./settings/files.ts";

export interface GoalDashboardContext {
	width: number;
	/** Pi's theme: theme.fg("accent", text), theme.bold(text), ... */
	theme: unknown;
	/** True while the user has the dashboard expanded. */
	expanded: boolean;
	/** Cut text to a width, adding "…" when it is cut. */
	fit(text: string, width: number): string;
}

export interface GoalUserModule {
	dashboard?(model: unknown, context: GoalDashboardContext): string[] | undefined | null;
	onEvent?(event: unknown): void | Promise<void>;
}

type Entry = { file: string; state: "loading" | "ready" | "failed"; mod?: GoalUserModule; error?: string; waiting: Array<() => void> };
const entries = new Map<string, Entry>();
let lastError: string | undefined;

/** Most rows a custom dashboard may return; extra rows are dropped. */
export const MODULE_MAX_DASHBOARD_LINES = 50;

/**
 * Turn whatever a module returned into safe rows: strings only, one row per
 * line, never more than the limit. Anything else means "use the built-in".
 */
export function cleanModuleLines(value: unknown): string[] | undefined {
	if (!Array.isArray(value)) return undefined;
	return value.flatMap(line => String(line).split(/\r?\n/)).slice(0, MODULE_MAX_DASHBOARD_LINES);
}

/** `~/x.mjs` and relative paths (relative to the agent folder) become absolute. */
export function userModuleFile(setting: string, env: NodeJS.ProcessEnv = process.env): string {
	const home = setting.startsWith("~/") ? path.join(os.homedir(), setting.slice(2)) : setting;
	return path.resolve(resolveAgentDir(env), home);
}

/** Forget loaded modules, so the next use imports the file again (session start). */
export function resetUserModule(): void {
	entries.clear();
	lastError = undefined;
}

/** Remember a problem for /goal-status. Only the latest is kept. */
export function reportUserModuleError(where: string, error: unknown): void {
	lastError = `${where}: ${error instanceof Error ? error.message : String(error)}`;
}

/** One line for /goal-status: where the module is and whether it works. */
export function userModuleStatus(setting: string | undefined): string | undefined {
	if (!setting) return undefined;
	const entry = entries.get(userModuleFile(setting));
	const state = lastError ? `problem: ${lastError}` : entry?.state === "ready" ? "loaded" : entry?.state === "failed" ? `problem: ${entry.error}` : "not loaded yet";
	return `${setting} (${state})`;
}

/**
 * The module if it is loaded. The first call starts the import and returns
 * nothing; `onLoaded` runs when it finishes so the caller can draw again.
 */
export function getUserModule(setting: string | undefined, onLoaded?: () => void): GoalUserModule | undefined {
	if (!setting) return undefined;
	const file = userModuleFile(setting);
	let entry = entries.get(file);
	if (!entry) {
		entry = { file, state: "loading", waiting: [] };
		entries.set(file, entry);
		void load(entry);
	}
	if (entry.state === "loading" && onLoaded) entry.waiting.push(onLoaded);
	return entry.state === "ready" ? entry.mod : undefined;
}

async function load(entry: Entry): Promise<void> {
	try {
		// The timestamp makes an edited file load fresh instead of coming from the import cache.
		const version = fs.statSync(entry.file).mtimeMs;
		entry.mod = await import(`${pathToFileURL(entry.file).href}?v=${version}`) as GoalUserModule;
		entry.state = "ready";
	} catch (error) {
		entry.state = "failed";
		entry.error = error instanceof Error ? error.message : String(error);
	}
	for (const done of entry.waiting.splice(0)) done();
}

/** Run `onEvent` for each event; a throw or rejection is recorded, never raised. */
export function sendEventToUserModule(setting: string | undefined, events: readonly unknown[]): void {
	const mod = getUserModule(setting);
	if (!mod?.onEvent) return;
	for (const event of events) {
		try {
			// Each call gets its own copy, so a module cannot change what other listeners see.
			void Promise.resolve(mod.onEvent(structuredClone(event))).catch(error => reportUserModuleError("onEvent", error));
		} catch (error) {
			reportUserModuleError("onEvent", error);
		}
	}
}
