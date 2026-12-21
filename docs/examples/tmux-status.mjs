// Keep a one-line status in a file, for a tmux or shell status bar.
//
//   { "module": "~/.pi/agent/tmux-status.mjs" }
//
// In tmux: set -g status-right '#(cat ~/.pi/agent/goal-status.txt)'

import { writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const FILE = join(homedir(), ".pi", "agent", "goal-status.txt");

// The second argument makes pi-goal-x pass the goal as well as the event.
export function onEvent(event, { goal }) {
	if (event.type === "goal_completed" || event.type === "goal_aborted" || !goal) return writeFileSync(FILE, "");
	const done = goal.taskProgress?.completed ?? 0;
	const total = goal.taskProgress?.total ?? 0;
	writeFileSync(FILE, `goal: ${goal.status.footerLabel} ${done}/${total}\n`);
}
