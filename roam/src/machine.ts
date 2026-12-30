// A session on another machine. The goal core works on a copy of what it reads there: the folder's goal files, the
// person's own settings, templates and trusted verify commands, and the goals root when one is configured.
import { basename, dirname, join } from "node:path";
import type { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
// Built by scripts/build-roam.mjs from src/core.ts, which gives it its types.
// @ts-ignore
import * as built from "../dist/core.js";
import { AGENT_FILES, Mirror } from "./mirror.ts";

type Context = typeof BACKGROUND_CONTEXT;

const { loadGoalSettings, otherMachines } = built as typeof import("./core.ts");

export class Machine {
	env: ExecutionEnv;
	readonly folder: string;
	/** The copy of the folder. The core takes it for the project. */
	readonly dir: string;
	private readonly home: string;
	private readonly project: Mirror;
	private readonly agent: Mirror;
	private goals: Mirror | undefined;

	private constructor(env: ExecutionEnv, folder: string, dir: string, home: string, agentDir: string) {
		this.env = env;
		this.folder = folder;
		this.dir = dir;
		this.home = home;
		this.project = new Mirror(env, folder, dir);
		this.agent = new Mirror(env, agentDir, `${dir}-agent`, AGENT_FILES, undefined);
		otherMachines.set(dir, { folder, agentDir: this.agent.dir });
	}

	static async open(env: ExecutionEnv, folder: string, dir: string, context: Context): Promise<Machine> {
		let said = "";
		const ran = await env.exec('printf "%s\\n%s" "$HOME" "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}"', { cwd: folder, onOutput: (text) => void (said += text) }, context);
		if (!ran.ok) throw ran.error;
		const [home, agentDir] = said.split("\n") as [string, string];
		return new Machine(env, folder, dir, home, agentDir);
	}

	async pull(env: ExecutionEnv, context: Context): Promise<boolean> {
		this.env = this.project.env = this.agent.env = env;
		const project = await this.project.pull(context);
		const agent = await this.agent.pull(context);
		return (await this.goalsRoot(context)) || project || agent;
	}

	/** Copies back what the core changed, and returns the files that kept the machine's version. */
	async push(context: Context): Promise<string[]> {
		return [...await this.project.push(context), ...await this.agent.push(context), ...await this.goals?.push(context) ?? []];
	}

	/** Goals kept outside the project (`goalsRoot`) are copied too. */
	private async goalsRoot(context: Context) {
		const set = loadGoalSettings(this.dir).goalsRoot;
		const there = set?.replace(/^~(?=\/|$)/, this.home).replace(/\/+$/, "");
		const known = otherMachines.get(this.dir)!;
		if (!there) {
			this.goals = undefined;
			delete known.goalsRoot;
			return false;
		}
		if (this.goals?.folder !== dirname(there)) {
			const name = basename(there);
			this.goals = new Mirror(this.env, dirname(there), `${this.dir}-goals`, [`${name}/`], `${name}/.metadata/.goals-pool-snapshot.json`);
			known.goalsRoot = join(this.goals.dir, name);
		}
		this.goals.env = this.env;
		return this.goals.pull(context);
	}
}
