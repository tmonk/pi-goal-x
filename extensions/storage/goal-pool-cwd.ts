/**
 * Which directory owns a checkout's goal pool. Pure disk reads of the `.git`
 * pointer, so the light startup shell can ask this without loading settings.
 */
import * as fs from "node:fs";
import * as path from "node:path";

const poolCwds = new Map<string, string>();

/**
 * The directory whose `.pi/goals` holds this checkout's pool. A linked git
 * worktree shares its repository's pool: goals describe work on the project, and
 * an agent-generated checkout must not start a second, invisible pool for the
 * same work — that is how a goal ends up duplicated and claimed twice.
 */
export function goalPoolCwd(cwd: string): string {
	const cached = poolCwds.get(cwd);
	if (cached !== undefined) return cached;
	const resolved = primaryCheckout(cwd);
	poolCwds.set(cwd, resolved);
	return resolved;
}

function primaryCheckout(cwd: string): string {
	try {
		const dotGit = path.join(cwd, ".git");
		if (!fs.lstatSync(dotGit).isFile()) return cwd;
		const pointer = fs.readFileSync(dotGit, "utf8").trim();
		if (!pointer.startsWith("gitdir:")) return cwd;
		const gitdir = path.resolve(cwd, pointer.slice("gitdir:".length).trim());
		// .../<repo>/.git/worktrees/<name>; any other layout (submodule, custom) keeps its own pool.
		const marker = `${path.sep}worktrees${path.sep}`;
		const at = gitdir.lastIndexOf(marker);
		if (at < 0) return cwd;
		const commonDir = gitdir.slice(0, at);
		return fs.existsSync(path.join(path.dirname(commonDir), "HEAD")) || path.basename(commonDir) === ".git"
			? path.dirname(commonDir)
			: cwd;
	} catch {
		return cwd;
	}
}

export function defaultGoalPoolRoot(cwd: string): string {
	return path.resolve(goalPoolCwd(cwd), ".pi/goals");
}
