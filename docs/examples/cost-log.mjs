// Append one line to a CSV for every finished goal: date, goal id, tokens, minutes.
//
//   { "module": "~/.pi/agent/cost-log.mjs" }

import { appendFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

const FILE = join(homedir(), ".pi", "agent", "goal-costs.csv");
let last; // The goal is gone once it completes, so keep the last one we saw.

export function onEvent(event, { goal }) {
	if (goal) last = goal;
	if (event.type !== "goal_completed" || last?.id !== event.goalId) return;
	appendFileSync(FILE, `${event.at.slice(0, 10)},${last.id},${last.usage.tokens},${Math.round(last.usage.activeSeconds / 60)}\n`);
}
