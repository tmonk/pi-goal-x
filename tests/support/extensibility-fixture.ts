/** A goal session with a temp agent folder, for tests of the extensibility settings, hooks and sinks. */
import { mkdirSync, rmSync, writeFileSync } from "node:fs";
import * as path from "node:path";
import { createExtensionHarness } from "./extension-harness.ts";
import { createGoal, goalFocusDetails } from "../../extensions/goal-record.ts";
import { writeActiveGoalFile } from "../../extensions/storage/goal-files.ts";
import { invalidateGoalSettingsCache } from "../../extensions/settings/files.ts";
import { resetUserModule } from "../../extensions/goal-user-module.ts";
import { removeDir, tempDir } from "./fs.ts";

export const APPROVED = { approved: true, disapproved: false, output: "All good\n<approved/>", model: "mock" };
export const REJECTED = { approved: false, disapproved: true, output: "Missing a test\n<disapproved/>", model: "mock" };

export interface Fixture {
	cwd: string;
	agent: string;
	h: ReturnType<typeof createExtensionHarness>;
	auditorCalls: any[];
	/** Write a file into the agent folder and return its path. */
	file(name: string, text: string): string;
	/** Replace the global or project settings file. */
	settings(scope: "global" | "project", value: unknown): void;
	/** Start the session, then run `update_goal(complete)` and return its text. */
	complete(): Promise<string>;
	cleanup(): void;
}

/** Create a project with one active goal and start the session. `env` is left set until cleanup. */
export async function startFixture(options: { auditor?: (args: any) => Promise<any>; global?: unknown; project?: unknown; tasks?: boolean; contract?: string } = {}): Promise<Fixture> {
	const root = tempDir("goal-ext-");
	const cwd = path.join(root, "proj");
	const agent = path.join(root, "agent");
	mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
	mkdirSync(agent, { recursive: true });
	const prior = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = agent;
	const goal = createGoal({ objective: "=== Goal ===\nObjective: Extensibility test", autoContinue: true, sisyphus: false }, Date.UTC(2026, 11, 21, 9, 0, 0));
	if (options.tasks) goal.taskList = { blockCompletion: false, proposedAt: "2026-12-21T09:00:00.000Z", tasks: [{ id: "a", title: "Deploy it", status: "pending" }, { id: "b", title: "Write it", status: "pending" }] };
	if (options.contract) goal.verificationContract = options.contract;
	writeActiveGoalFile({ cwd }, goal);
	const auditorCalls: any[] = [];
	const settings = (scope: "global" | "project", value: unknown) => {
		const target = scope === "global" ? path.join(agent, "pi-goal-x-settings.json") : path.join(cwd, ".pi", "pi-goal-x-settings.json");
		writeFileSync(target, JSON.stringify(value));
		invalidateGoalSettingsCache();
	};
	if (options.global) settings("global", options.global);
	if (options.project) settings("project", options.project);
	const h = createExtensionHarness({
		cwd, sessionId: "ext-session", systemPrompt: "base prompt",
		sessionEntries: [{ type: "custom", customType: "pi-goal-focus", data: goalFocusDetails(goal.id, "created") }],
		runCompletionAuditor: async (args: any) => { auditorCalls.push(args); return (options.auditor ?? (async () => APPROVED))(args); },
	});
	await h.handlers.get("session_start")?.({ reason: "start" }, h.ctx);
	await h.handlers.get("before_agent_start")?.({ systemPrompt: "base", prompt: "test", systemPromptOptions: {} }, h.ctx);
	return {
		cwd, agent, h, auditorCalls, settings,
		file: (name, text) => { const target = path.join(agent, name); writeFileSync(target, text); return target; },
		async complete() {
			const result = await (h.tools.get("update_goal")!.execute as any)("c1", { status: "complete" }, undefined, undefined, h.ctx);
			return result.content.map((part: any) => part.text).join("\n");
		},
		cleanup() {
			resetUserModule();
			invalidateGoalSettingsCache();
			if (prior === undefined) delete process.env.PI_CODING_AGENT_DIR; else process.env.PI_CODING_AGENT_DIR = prior;
			removeDir(root);
			rmSync(root, { recursive: true, force: true });
		},
	};
}
