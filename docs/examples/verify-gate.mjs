// Decide a completion yourself, before the model auditor is paid for.
//
//   { "module": "~/.pi/agent/verify-gate.mjs", "verify": ["npm test", "npm run lint"] }
//
// - If any verify command failed, the completion is rejected.
// - If the project has a `.goal-checks` file that says "pass", the goal is approved without a model audit.
// - Otherwise the model auditor runs as usual.

import { readFileSync } from "node:fs";
import { join } from "node:path";

export function beforeComplete(goal, { cwd, verify }) {
	const failed = verify.find(check => !check.ok);
	if (failed) return { block: `\`${failed.command}\` is failing.` };
	try {
		if (readFileSync(join(cwd, ".goal-checks"), "utf8").trim() === "pass") return { approve: "All checks pass (.goal-checks)." };
	} catch { /* no checks file: let the auditor decide */ }
	return { note: `${verify.length} verify command(s) passed.` };
}
