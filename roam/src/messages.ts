// The titles Pi Roam shows for the plugin's views. pi's own wording lives in extensions/i18n.
import { goalPlugin } from "./plugin.ts";

export const messages = goalPlugin.messages({
	en: { goal: "Goal", openCommand: "Open goal", pauseCommand: "Pause goal", resumeCommand: "Resume goal", draftCommand: "Draft a goal…", startCommand: "Start a goal…", typeGoal: "Type what should be done" },
});
