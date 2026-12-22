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
 * One declarative row table for the settings menu. Rendering and dispatch
 * both derive from SETTING_ROWS so the displayed fields and the selectable
 * fields can never drift apart. Rows are grouped into sections.
 */
export type SettingRow = {
	key: keyof GoalSettings | string;
	label: string;
	section: string;
	kind: "boolean" | "modelSelector" | "thinking" | "positiveInteger" | "choice" | "verify";
	/** The allowed values of a "choice" row. */
	choices?: string[];
	/** Settings path for the mutation (defaults to [key]). */
	path?: string[];
	help?: string;
};

/** Built when the menu opens, so labels follow the chosen language. */
export const settingRows = (config: GoalSettings): SettingRow[] => [
	{ key: "autoSelectSingleGoal", label: "autoSelectSingleGoal", section: t("Goal behavior"), kind: "boolean" },
	{ key: "hideUnfocusedBanner", label: "hideUnfocusedBanner", section: t("Goal behavior"), kind: "boolean" },
	{ key: "hideUnfocusedPrompt", label: "hideUnfocusedPrompt", section: t("Goal behavior"), kind: "boolean" },
	{ key: "disableContracts", label: "disableContracts", section: t("Goal behavior"), kind: "boolean" },
	{ key: "strictExecutionContract", label: t("explicit execution contracts (opt-in)"), section: t("Goal behavior"), kind: "boolean" },
	{ key: "maxAutonomousRuns", label: t("autonomous run allowance"), section: t("Goal behavior"), kind: "positiveInteger" },
	{ key: "showAutonomousRuns", label: t("show autonomous runs line"), section: t("Goal behavior"), kind: "boolean" },
	{ key: "showContextUsage", label: t("show context usage line"), section: t("Goal behavior"), kind: "boolean" },
	{ key: "stallTimeoutMinutes", label: t("stall timeout (minutes)"), section: t("Goal behavior"), kind: "positiveInteger" },
	{ key: "maxIdleTurns", label: t("pause after idle turns (0 = never)"), section: t("Goal behavior"), kind: "positiveInteger" },
	{ key: "maxGoalMinutes", label: t("goal time limit (minutes, 0 = none)"), section: t("Goal behavior"), kind: "positiveInteger" },
	{ key: "draftStyle", label: t("draft style"), section: t("Goal behavior"), kind: "choice", choices: ["ask", "propose"],
		help: t("ask: the drafter asks questions first. propose: it drafts straight away and you tweak it.") },
	{ key: "objectiveMaxChars", label: t("max objective length (0 = none)"), section: t("Goal behavior"), kind: "positiveInteger" },
	{ key: "idleContinuationBackoff", label: t("slow repeated idle replies (opt-in)"), section: t("Advanced execution"), kind: "boolean",
		help: t("Slows repeated replies without recognized work. May delay reasoning or custom tools. For a hard stop, set an autonomous run allowance.") },
	{ key: "disableTasks", label: "disableTasks", section: t("Task tracking"), kind: "boolean" },
	{ key: "subtaskDepth", label: "subtaskDepth", section: t("Task tracking"), kind: "positiveInteger" },
	{ key: "disabled", label: t("auditor disabled"), section: t("Completion auditor"), kind: "boolean" },
	{ key: "provider", label: "provider", section: t("Completion auditor"), kind: "modelSelector" },
	{ key: "model", label: "model", section: t("Completion auditor"), kind: "modelSelector" },
	{ key: "thinkingLevel", label: "thinking_level", section: t("Completion auditor"), kind: "thinking" },
	{ key: "auditorTimeoutMinutes", label: t("audit time limit (minutes, 0 = none)"), section: t("Completion auditor"), kind: "positiveInteger" },
	{ key: "auditorMaxToolCalls", label: t("audit tool call limit (0 = none)"), section: t("Completion auditor"), kind: "positiveInteger" },
	// Issue #26: opt-in blocker Oracle. Disabled by default; provider/model
	// must BOTH be set explicitly — the executor model is never used silently.
	{ key: "oracleEnabled", label: t("oracle enabled"), section: t("Blocker Oracle"), kind: "boolean", path: ["oracle", "enabled"] },
	{ key: "oracleProviderModel", label: t("oracle provider/model"), section: t("Blocker Oracle"), kind: "modelSelector", path: ["oracle"] },
	{ key: "oracleThinkingLevel", label: t("oracle thinking_level"), section: t("Blocker Oracle"), kind: "thinking", path: ["oracle", "thinkingLevel"] },
	{ key: "oracleProjectResources", label: t("oracle project resources"), section: t("Blocker Oracle"), kind: "boolean", path: ["oracle", "projectResources"] },
	{ key: "oracleMaxFailedAttemptsPerBlocker", label: t("max failed attempts per blocker"), section: t("Blocker Oracle"), kind: "positiveInteger", path: ["oracle", "maxFailedAttemptsPerBlocker"] },
	// Profiles and verify commands are written by hand in the settings file; the menu switches the profile and trusts verify commands.
	...(Object.keys(config.profiles ?? {}).length ? [{ key: "profile", label: t("profile"), section: t("Profiles"), kind: "choice" as const, choices: [NO_PROFILE, ...Object.keys(config.profiles ?? {})] }] : []),
	...(config.verify ? [{ key: "verify", label: "verify", section: t("Profiles"), kind: "verify" as const }] : []),
];

export const NO_PROFILE = "(none)";
export const BOOLEAN_KEYS = new Set<string>([
	"idleContinuationBackoff", "strictExecutionContract", "disabled", "disableTasks", "disableContracts", "autoSelectSingleGoal",
	"auditorProjectResources", "hideUnfocusedBanner", "hideUnfocusedPrompt", "showAutonomousRuns", "showContextUsage",
]);

/** Integer settings whose minimum is 0; every other integer setting starts at 1. */
export const ZERO_ALLOWED_KEYS = new Set<string>(["stallTimeoutMinutes", "objectiveMaxChars", "maxAutonomousRuns", "maxIdleTurns", "maxGoalMinutes", "auditorTimeoutMinutes", "auditorMaxToolCalls"]);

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
