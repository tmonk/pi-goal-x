// The goal as the model reads it: the Pi extension's prompt, with Pi Roam's way of controlling a goal.
import type { GoalRecord } from "../extensions/goal-record.ts";
import { goalPromptParts, type GoalHostPolicy } from "../extensions/prompts/goal-prompts.ts";

const ROAM_POLICY: GoalHostPolicy = {
	runs: "- The goal continues by itself until it is complete, paused or blocked.",
	controls: '- update_goal({status: "paused", reason: "…"}) pauses immediately. The user can ask you to pause, resume or clear the goal: use goal_control.',
	continuing: "- Keep pursuing the goal; no scheduling declaration is needed.",
	objective: "- The objective is immutable: never edit it yourself. To change it, the user must ask you to clear the goal and create a new one.",
};

export function goalText(goal: GoalRecord): string {
	const { state, counters } = goalPromptParts(goal, undefined, undefined, true, ROAM_POLICY);
	return [state, counters].filter(Boolean).join("\n");
}
