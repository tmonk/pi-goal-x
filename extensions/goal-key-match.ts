import { matchesKey } from "@earendil-works/pi-tui";
import { GOAL_KEY_ACTIONS, bindingKeys, keyActionBinding } from "./goal-controls.ts";
import { loadGoalSettings } from "./settings/resolve.ts";

const COMMAND_KEYS = GOAL_KEY_ACTIONS.filter(action => action.path[1] === "commands");

/** The command shortcut that this key is bound to in these settings, if any. */
export function commandKeyAction(data: string, settings: unknown) {
	return COMMAND_KEYS.find(action => bindingKeys(keyActionBinding(settings, action)).some(key => matchesKey(data, key)));
}

/** Is this key a command shortcut? Before any goal exists this is all the keyboard hook has to know. */
export function isCommandKey(data: string, cwd: string): boolean {
	return commandKeyAction(data, loadGoalSettings(cwd)) !== undefined;
}
