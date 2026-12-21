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
	onEvent?(event: unknown, context?: { goal: unknown }): void | Promise<void>;
}
export type UserModuleSetting = string | string[] | undefined;
const filesOf = (setting: UserModuleSetting) => [setting ?? []].flat().map(file => userModuleFile(file));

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
export function userModuleStatus(setting: UserModuleSetting): string | undefined {
	const lines = filesOf(setting).map(file => {
		const entry = entries.get(file);
		return `${file} (${entry?.state === "ready" ? "loaded" : entry?.state === "failed" ? `problem: ${entry.error}` : "not loaded yet"})`;
	});
	return lines.length ? lines.join(", ") + (lastError ? ` — last problem: ${lastError}` : "") : undefined;
}

/**
 * The modules that are loaded, in order. The first call starts the imports;
 * `onLoaded` runs as each finishes.
 */
export function getUserModules(setting: UserModuleSetting, onLoaded?: () => void): GoalUserModule[] {
	return filesOf(setting).flatMap(file => {
		let entry = entries.get(file);
		if (!entry) {
			entry = { file, state: "loading", waiting: [] };
			entries.set(file, entry);
			void load(entry);
		}
		if (entry.state === "loading" && onLoaded) entry.waiting.push(onLoaded);
		return entry.state === "ready" && entry.mod ? [entry.mod] : [];
	});
}

/** Resolves when every module in the list has finished loading, or failed. */
export const loadingUserModules = (setting: UserModuleSetting) => Promise.all(filesOf(setting).map(file => {
	const entry = entries.get(file);
	return entry?.state === "loading" ? new Promise<void>(done => entry.waiting.push(done)) : undefined;
}));

/** One module for drawing: the only loaded one, or the first of several that returns lines. */
export function getUserModule(setting: UserModuleSetting, onLoaded?: () => void): GoalUserModule | undefined {
	const mods = getUserModules(setting, onLoaded);
	if (mods.length < 2) return mods[0];
	return { dashboard: (model, context) => {
		for (const mod of mods) {
			try { const lines = cleanModuleLines(mod.dashboard?.(structuredClone(model), context)); if (lines) return lines; } catch (error) { reportUserModuleError("dashboard", error); }
		}
	} };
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

/** Run `onEvent` for each event in every module; a failure is recorded, never raised. */
export function sendEventToUserModule(setting: UserModuleSetting, events: readonly unknown[], goal?: () => unknown): Promise<unknown> {
	const running: Promise<unknown>[] = [];
	for (const mod of getUserModules(setting)) {
		if (!mod.onEvent) continue;
		const context = mod.onEvent.length > 1 ? { goal: goal?.() } : undefined;
		for (const event of events) {
			try {
				// Each call gets its own copy, so a module cannot change what other listeners see.
				running.push(Promise.resolve(mod.onEvent(structuredClone(event), context && structuredClone(context))).catch(error => reportUserModuleError("onEvent", error)));
			} catch (error) {
				reportUserModuleError("onEvent", error);
			}
		}
	}
	return Promise.all(running);
}
