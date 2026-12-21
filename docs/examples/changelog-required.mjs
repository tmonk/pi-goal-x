// A goal that changes source code must also add a line to CHANGELOG.md.
//
//   { "module": "~/.pi/agent/changelog-required.mjs" }

import { execFileSync } from "node:child_process";

export function beforeComplete(goal, { cwd }) {
	let changed;
	try {
		changed = execFileSync("git", ["status", "--porcelain", "-uall"], { cwd, encoding: "utf8" })
			.split("\n").filter(Boolean).map(line => line.slice(3));
	} catch { return; }
	const touchedSource = changed.some(file => /^(src|lib|extensions)\//.test(file));
	if (touchedSource && !changed.includes("CHANGELOG.md")) return { block: "Source changed but CHANGELOG.md did not. Add a line under the newest heading." };
}
