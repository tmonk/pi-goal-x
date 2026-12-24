/**
 * The goal commands: their ids, the paths they can be invoked by, and the Pi
 * command entries that run them. Light on purpose: it loads at startup, and
 * the handlers behind the entries load on first use.
 */
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import { t } from "./i18n/index.ts";

/** Stable action IDs; invocation names are preferences, not lifecycle logic. */
/** Label and help are read lazily, so they follow the language chosen at startup. */
const command = <const Id extends string>(id: Id, label: () => string, help: () => string): readonly [Id, string, string] => {
	const row: [Id, string, string] = [id, "", ""];
	Object.defineProperties(row, { 1: { get: label, enumerable: true }, 2: { get: help, enumerable: true } });
	return row;
};
export const GOAL_COMMANDS = [
	command("goal", () => t("Draft a goal"), () => t("Start a guided goal with confirmation.")),
	command("sisyphus", () => t("Draft a Sisyphus goal"), () => t("Draft an ordered, persistent goal.")),
	command("goal-direct", () => t("Start a goal directly"), () => t("Create a goal immediately from the supplied objective.")),
	command("sisyphus-direct", () => t("Start Sisyphus directly"), () => t("Create an ordered goal immediately.")),
	command("goal-tweak", () => t("Revise the goal"), () => t("Revise the objective or budget, with confirmation.")),
	command("goal-pause", () => t("Pause the goal"), () => t("Pause the goal and stop the current turn.")),
	command("goal-resume", () => t("Resume the goal"), () => t("Continue and renew the autonomous run allowance.")),
	command("goal-clear", () => t("Clear the goal"), () => t("Archive the goal after confirmation.")),
	command("goal-list", () => t("List goals"), () => t("Show the open goals in this project.")),
	command("goal-status", () => t("Show goal status"), () => t("Show progress; accepts verbose and health.")),
	command("goal-refresh", () => t("Refresh goal state"), () => t("Read goal files and settings again.")),
	command("goal-recovery", () => t("Recover goal files"), () => t("Inspect recovery information; repair requires confirmation.")),
	command("goal-focus", () => t("Focus a goal"), () => t("Choose the goal this session works on.")),
	command("goal-sessions", () => t("Show goal sessions"), () => t("Show which session holds each goal in this pool.")),
	command("goal-unfocus", () => t("Unfocus the goal"), () => t("Detach this session, leaving the shared goal open.")),
	command("goal-settings", () => t("Goal settings"), () => t("Open settings. /goal-settings always remains available.")),
	command("goal-cancel", () => t("Cancel a draft"), () => t("Cancel the guided draft without creating a goal.")),
] as const;
export type GoalCommandId = typeof GOAL_COMMANDS[number][0];
export type GoalCommands = Partial<Record<GoalCommandId, string[]>>;

/** What each command's slash entry says in the command palette. Commands are registered in this order. */
const COMMAND_DESCRIPTIONS: Record<GoalCommandId, () => string> = {
	"goal": () => t("Draft a regular goal with clarification, task planning, and confirmation."),
	"sisyphus": () => t("Draft a Sisyphus goal with clarification, task planning, and confirmation."),
	"goal-cancel": () => t("Cancel the in-progress guided draft without creating or modifying a goal."),
	"goal-direct": () => t("Create and start a regular goal immediately, without drafting."),
	"sisyphus-direct": () => t("Create and start a Sisyphus goal immediately, without drafting."),
	"goal-list": () => t("List all open goals and the current focus."),
	"goal-status": () => t("Show the unified goal dashboard (read-only). Append \"verbose\" for full detail or \"health\" for storage/runtime checks."),
	"goal-refresh": () => t("Re-read goal storage caches (pool, ledger, settings) from disk and report what changed. Picks up external edits to .pi files — no file watchers needed."),
	"goal-recovery": () => t("Read-only storage/recovery report (malformed goal files, malformed ledger lines, stale locks, orphaned snapshot data). Append \"repair\" to remove stale locks and refresh the pool snapshot after confirmation (with backup)."),
	"goal-focus": () => t("Choose which open goal this session focuses on."),
	"goal-sessions": () => t("Show which session holds each goal in this pool."),
	"goal-unfocus": () => t("Stop focusing the current goal (session only; goal stays open)."),
	"goal-settings": () => t("Goal settings and controls; accepts controls for commands, keys and pause order."),
	"goal-tweak": () => t("Revise the current goal or its token budget with confirmation."),
	"goal-clear": () => t("Archive the current goal after confirmation (user-owned abandonment)."),
	"goal-pause": () => t("Pause the currently running goal and stop its turn."),
	"goal-resume": () => t("Continue now and renew the configured autonomous-run allowance. Any text after the command is sent to the agent."),
};

const PI_COMMAND_ROOTS = new Set("settings model tree thinking scoped-models export import share bug copy name session changelog hotkeys fork clone trust login logout new compact resume reload quit".split(" "));
function normalizeCommandPath(value: unknown): string | undefined {
	if (typeof value !== "string") return undefined;
	const route = value.trim().replace(/^\//, "").replace(/\s+/g, " ");
	return route.length <= 96 && /^[a-z][a-z0-9_-]*(?: [a-z][a-z0-9_-]*)*$/.test(route) ? route : undefined;
}
export function parseCommandPaths(value: unknown): string[] | undefined {
	if (!Array.isArray(value) || value.length > 16) return undefined;
	const paths = value.map(normalizeCommandPath);
	return paths.every((route): route is string => route !== undefined) ? [...new Set(paths)] : undefined;
}
export function commandPaths(commands: GoalCommands | undefined, id: GoalCommandId): string[] {
	return commands?.[id] ?? [id];
}

export interface GoalCommandRoute { path: string; id: GoalCommandId }
export function commandRoutes(commands: GoalCommands | undefined): GoalCommandRoute[] {
	const routes = GOAL_COMMANDS.flatMap(([id]) => commandPaths(commands, id).map(path => ({ path, id })));
	if (!routes.some(route => route.path === "goal-settings")) routes.push({ path: "goal-settings", id: "goal-settings" });
	return routes.sort((a, b) => b.path.length - a.path.length);
}
export function commandProblems(commands: GoalCommands | undefined, occupiedRoots: readonly string[] = []): string[] {
	const problems: string[] = [];
	const owners = new Map<string, GoalCommandId>();
	for (const [id] of GOAL_COMMANDS) for (const route of commandPaths(commands, id)) {
		const root = route.split(" ")[0]!;
		if (PI_COMMAND_ROOTS.has(root) || occupiedRoots.includes(root)) problems.push(t("/{root} belongs to Pi or another command.", { root }));
		if (root === "goal-settings" && id !== "goal-settings") problems.push(t("/goal-settings is reserved for settings recovery."));
		const owner = owners.get(route);
		if (owner && owner !== id) problems.push(t("/{route} is already assigned to {owner}.", { route, owner }));
		owners.set(route, id);
	}
	return [...new Set(problems)];
}
export function matchCommandRoute(routes: readonly GoalCommandRoute[], root: string, args: string): { id: GoalCommandId; args: string } | undefined {
	const input = root + (args ? ` ${args}` : "");
	for (const route of routes) {
		const matched = new RegExp(`^${route.path.split(" ").join("\\s+")}(?=$|\\s)`).exec(input);
		if (matched) return { id: route.id, args: input.slice(matched[0].length).trimStart() };
	}
	return undefined;
}


/**
 * Registers one Pi command per root word of every configured path. `run` does the
 * work, so the caller decides when the handlers are loaded.
 */
export function registerCommandRoots(
	pi: Pick<ExtensionAPI, "registerCommand">,
	commands: GoalCommands | undefined,
	run: (id: GoalCommandId, args: string, ctx: ExtensionContext) => Promise<void>,
): void {
	const routes = commandRoutes(commands);
	const roots = (Object.keys(COMMAND_DESCRIPTIONS) as GoalCommandId[]).flatMap(id => commandPaths(commands, id).map(route => route.split(" ")[0]!));
	for (const root of new Set([...roots, "goal-settings"])) {
		const rootRoutes = routes.filter(route => route.path.split(" ")[0] === root);
		const direct = rootRoutes.find(route => route.path === root);
		pi.registerCommand(root, {
			description: direct ? COMMAND_DESCRIPTIONS[direct.id]() : t("Goal actions: {actions}", { actions: rootRoutes.map(route => route.path.slice(root.length + 1)).join(", ") }),
			getArgumentCompletions: prefix => rootRoutes.filter(route => route.path !== root && route.path.slice(root.length + 1).startsWith(prefix)).map(route => ({ value: route.path.slice(root.length + 1), label: route.path.slice(root.length + 1), description: GOAL_COMMANDS.find(([id]) => id === route.id)![1] })),
			handler: async (args, ctx) => {
				const match = matchCommandRoute(routes, root, args);
				if (match) await run(match.id, match.args, ctx);
				else ctx.ui.notify(t("Choose a goal command: {commands}", { commands: rootRoutes.map(route => `/${route.path}`).join(", ") }), "info");
			},
		});
	}
}
