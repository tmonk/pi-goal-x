// Keep the agent out of files you want to change yourself: CI config, lock files, migrations.
// A goal that touches one cannot complete. The agent is told which files, so it can undo the change or stop and ask you.
//
//   { "module": "~/.pi/agent/protect-paths.mjs" }

import { execFileSync } from "node:child_process";

const PROTECTED = [/^\.github\//, /(^|\/)package-lock\.json$/, /(^|\/)pnpm-lock\.yaml$/, /^migrations\//];

export function beforeComplete(goal, { cwd }) {
	let changed;
	try {
		changed = execFileSync("git", ["status", "--porcelain", "-uall"], { cwd, encoding: "utf8" })
			.split("\n").filter(Boolean).map(line => line.slice(3));
	} catch { return; } // not a git folder: nothing to check
	const hit = changed.filter(file => PROTECTED.some(pattern => pattern.test(file)));
	if (hit.length) return { block: `Protected files were changed: ${hit.join(", ")}. Undo those changes, or stop and ask the user.` };
}
