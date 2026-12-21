// Save an undo point every time a task completes, without touching your branch or working tree.
// Each one is a git ref: `git diff refs/pi-goal/<goal id>/<n>` shows what changed since, and
// `git checkout refs/pi-goal/<goal id>/<n> -- .` brings that state back.
//
//   { "module": "~/.pi/agent/checkpoint-refs.mjs" }

import { execFileSync } from "node:child_process";

const counts = new Map();

export function onEvent(event) {
	if (event.type !== "task_complete") return;
	try {
		const commit = execFileSync("git", ["stash", "create"], { encoding: "utf8" }).trim();
		if (!commit) return; // nothing changed since the last commit
		const n = (counts.get(event.goalId) ?? 0) + 1;
		counts.set(event.goalId, n);
		execFileSync("git", ["update-ref", `refs/pi-goal/${event.goalId}/${n}`, commit]);
	} catch { /* not a git folder, or git is busy: skip this checkpoint */ }
}
