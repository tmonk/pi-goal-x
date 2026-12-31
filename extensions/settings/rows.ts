// The settings a person can change, and how a change is applied. The terminal menu and Pi Roam's form both use it.
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { GoalToolProfile, SchedulerSlice, StateSlice } from "../goal-core-types.ts";
import type { GoalControlsCore } from "../widgets/goal-controls-dialog.ts";
import { t } from "../i18n/index.ts";
import { loadGoalSettings } from "./resolve.ts";
import { mutateSettingsLayer, type SettingsMutation } from "./mutate.ts";
import type { GoalSettings, SettingsScope } from "./schema.ts";

type ChangeCore = GoalToolProfile & StateSlice<"tasksEnabled"> & SchedulerSlice<"refreshSettings"> & Pick<GoalControlsCore, "updateUI">;

/**
 * One declarative row table for the settings screens (pi's menu and Pi Roam's form). Rows are grouped into sections.
 * A row's `key` and `path` are what a settings file holds; its label is what people read.
 */
export type SettingRow = {
	key: keyof GoalSettings | string;
	label: string;
	section: string;
	kind: "boolean" | "modelSelector" | "thinking" | "positiveInteger" | "choice" | "verify";
	/** The allowed values of a "choice" row. */
	choices?: string[];
	/** Settings path for the mutation (defaults to [key]). A model row's path holds `provider` and `model`. */
	path?: string[];
	help?: string;
	/** Hidden until "advanced settings" is opened. */
	advanced?: boolean;
	/** The file stores the opposite (`disableTasks`), so the screens can say "task lists: on". */
	inverted?: boolean;
	/** What 0 means for a number. A number row without it starts at 1. */
	zero?: string;
	/** Changes nothing outside the terminal, so Pi Roam leaves it out. */
	terminalOnly?: boolean;
};

/** The settings paths a row reads and writes. A model is a provider and a model. */
export const rowPaths = (row: SettingRow): string[][] => row.kind === "modelSelector"
	? [[...(row.path ?? []), "provider"], [...(row.path ?? []), "model"]]
	: [row.path ?? [String(row.key)]];

export function valueAtPath(obj: unknown, path: string[]): unknown {
	let cursor: unknown = obj;
	for (const segment of path) {
		if (!cursor || typeof cursor !== "object") return undefined;
		cursor = (cursor as Record<string, unknown>)[segment];
	}
	return cursor;
}

/** Whether a switch shows as on. */
export const isOn = (config: GoalSettings, row: SettingRow): boolean => (valueAtPath(config, rowPaths(row)[0]!) === true) !== !!row.inverted;

/** Built when the screen opens, so labels follow the chosen language. */
export const settingRows = (config: GoalSettings): SettingRow[] => {
	const planning = t("Planning");
	const checking = t("Completion check");
	const pausing = t("When to pause");
	const oracle = t("Help when blocked");
	const focus = t("Focus and reminders");
	const noLimit = t("no limit");
	return [
		{ key: "draftStyle", label: t("draft style"), section: planning, kind: "choice", choices: ["ask", "propose"],
			help: t("ask: the drafter asks questions first. propose: it drafts straight away and you tweak it.") },
		{ key: "disableTasks", label: t("task lists"), section: planning, kind: "boolean", inverted: true,
			help: t("Plan a goal as a list of tasks and tick them off.") },
		{ key: "subtaskDepth", label: t("subtask levels"), section: planning, kind: "positiveInteger", advanced: true,
			help: t("How many levels of subtasks the agent can create.") },
		{ key: "objectiveMaxChars", label: t("longest objective (characters)"), section: planning, kind: "positiveInteger", advanced: true, zero: noLimit },

		{ key: "disabled", label: t("completion auditor"), section: checking, kind: "boolean", inverted: true,
			help: t("A second agent checks the work before a goal is marked complete.") },
		{ key: "provider", label: t("auditor model"), section: checking, kind: "modelSelector" },
		{ key: "thinkingLevel", label: t("auditor thinking level"), section: checking, kind: "thinking" },
		{ key: "disableContracts", label: t("completion requirements"), section: checking, kind: "boolean", inverted: true,
			help: t("Goals and tasks can say what must be true, with evidence, before they count as done.") },
		{ key: "auditorTimeoutMinutes", label: t("audit time limit (minutes)"), section: checking, kind: "positiveInteger", advanced: true, zero: noLimit },
		{ key: "auditorMaxToolCalls", label: t("audit tool call limit"), section: checking, kind: "positiveInteger", advanced: true, zero: noLimit },

		{ key: "maxIdleTurns", label: t("pause after idle turns"), section: pausing, kind: "positiveInteger", zero: t("off"),
			help: t("Automatic turns in a row with no tool call.") },
		{ key: "maxAutonomousRuns", label: t("automatic run limit"), section: pausing, kind: "positiveInteger", zero: t("no automatic runs"),
			help: t("Runs the goal may start by itself before it waits for /goal-resume.") },
		{ key: "maxGoalMinutes", label: t("goal time limit (minutes)"), section: pausing, kind: "positiveInteger", zero: noLimit },
		{ key: "idleContinuationBackoff", label: t("slow repeated idle replies"), section: pausing, kind: "boolean", advanced: true,
			help: t("Waits longer between idle replies instead of pausing. For a hard stop, set an automatic run limit.") },
		{ key: "strictExecutionContract", label: t("agent must say ready or waiting"), section: pausing, kind: "boolean", advanced: true,
			help: t("Lets the agent wait for something. After each run it has to say whether to carry on or wait.") },

		// Off by default: provider and model must both be set, so the agent's own model is never used silently.
		{ key: "oracleEnabled", label: t("blocker oracle"), section: oracle, kind: "boolean", path: ["oracle", "enabled"], advanced: true,
			help: t("A second model advises before a goal is marked blocked. It needs a model below.") },
		{ key: "oracleProviderModel", label: t("oracle model"), section: oracle, kind: "modelSelector", path: ["oracle"], advanced: true },
		{ key: "oracleThinkingLevel", label: t("oracle thinking level"), section: oracle, kind: "thinking", path: ["oracle", "thinkingLevel"], advanced: true },
		{ key: "oracleProjectResources", label: t("oracle uses project skills and extensions"), section: oracle, kind: "boolean", path: ["oracle", "projectResources"], advanced: true },
		{ key: "oracleMaxFailedAttemptsPerBlocker", label: t("oracle tries per blocker (1-3)"), section: oracle, kind: "positiveInteger", path: ["oracle", "maxFailedAttemptsPerBlocker"], advanced: true },

		{ key: "autoSelectSingleGoal", label: t("focus the only open goal"), section: focus, kind: "boolean", advanced: true },
		{ key: "hideUnfocusedBanner", label: t("show a notice when no goal is focused"), section: focus, kind: "boolean", inverted: true, advanced: true, terminalOnly: true },
		{ key: "hideUnfocusedPrompt", label: t("remind the agent of open goals"), section: focus, kind: "boolean", inverted: true, advanced: true },
		{ key: "showContextUsage", label: t("tell the agent how full its context is"), section: focus, kind: "boolean", advanced: true },

		// Profiles and verify commands are written by hand in the settings file; the screens switch the profile and trust verify commands.
		...(Object.keys(config.profiles ?? {}).length ? [{ key: "profile", label: t("profile"), section: t("Profiles"), kind: "choice" as const, choices: [NO_PROFILE, ...Object.keys(config.profiles ?? {})] }] : []),
		...(config.verify ? [{ key: "verify", label: t("verify commands"), section: t("Profiles"), kind: "verify" as const }] : []),
	];
};

export const NO_PROFILE = "(none)";

/**
 * Writes one setting, then applies what the change affects right away: the goal
 * tool list when `disableTasks` changed, the idle pacing, and the display.
 * The settings menu and the host RPC both use it. Throws when the write is refused.
 */
export function changeGoalSetting(core: ChangeCore, ctx: ExtensionContext, scope: SettingsScope, mutation: SettingsMutation): void {
	mutateSettingsLayer({ scope, cwd: ctx.cwd, mutation });
	const tasksEnabledNow = !loadGoalSettings(ctx.cwd).disableTasks;
	if (tasksEnabledNow !== core.state.tasksEnabled) core.installGoalToolProfile(tasksEnabledNow);
	if (mutation.path[0] === "idleContinuationBackoff") core.scheduler.refreshSettings(ctx);
	core.updateUI(ctx);
}
