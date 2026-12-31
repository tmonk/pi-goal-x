/** One-shot and RPC runs (docs/agents.md). The real `pi -p` runs are in tests/e2e/goal-print-mode-cli.test.ts. */
import assert from "node:assert/strict";
import test from "node:test";
import { createGoalHeadless } from "../extensions/goal-headless.ts";
import { createGoal, type GoalRecord } from "../extensions/goal-record.ts";
import { createExtensionHarness } from "./support/extension-harness.ts";
import { tempDir, removeDir } from "./support/fs.ts";

test("the run state is recorded once per change, and says whether another turn is coming", () => {
	const entries: unknown[] = [];
	let goal: GoalRecord | null = createGoal({ objective: "Ship it", autoContinue: true, sisyphus: false });
	const headless = createGoalHeadless({ appendEntry: (_type, data) => { entries.push(data); } }, () => goal);
	let idle = true;
	const ctx = { mode: "rpc", isIdle: () => idle } as never;
	const scheduler = (phase: string) => ({ ...goal!.scheduler!, phase }) as GoalRecord["scheduler"];

	goal = { ...goal, scheduler: { version: 1, owner: "s", generation: "g", used: 0, phase: "ready", repairUsed: false } as GoalRecord["scheduler"] };
	headless.report(ctx);
	headless.report(ctx);
	goal = { ...goal, scheduler: scheduler("waiting") };
	headless.report(ctx);
	goal = { ...goal, status: "blocked", pauseReason: "no key", scheduler: scheduler("idle") };
	headless.report(ctx);
	goal = null;
	idle = false;
	headless.report(ctx); // unfocused while a turn runs: the run is not over yet
	assert.equal(entries.length, 3);
	idle = true;
	headless.report(ctx);

	const id = (entries[0] as { goalId: string }).goalId;
	assert.deepEqual(entries, [
		{ v: 1, goalId: id, status: "active", next: "turn" },
		{ v: 1, goalId: id, status: "active", next: "wait" },
		{ v: 1, goalId: id, status: "blocked", next: "none", reason: "no key" },
		{ v: 1, goalId: id, status: "none", next: "none" },
	]);
});

for (const [choice, cleared] of [[undefined, false], ["Keep goal", false], ["Clear goal", true]] as const) {
	test(`in the terminal, /goal-clear answered with ${choice ?? "nothing"} ${cleared ? "clears" : "keeps"} the goal`, async (t) => {
		const cwd = tempDir("goal-clear-");
		t.after(() => removeDir(cwd));
		let asked: string[] = [];
		const h = createExtensionHarness({ cwd, hasUI: true, mode: "tui", ui: { select: async (_title: string, options: string[]) => { asked = options; return choice; } } });
		await h.sessionStart();
		await h.runCommand("goal-direct", "Ship it");
		await h.runCommand("goal-clear");
		assert.equal(asked[0], "Keep goal", "the safe answer is first, so it is the one Enter picks");
		assert.equal(h.core.state.goal === null, cleared);
		await h.emit("session_shutdown", {});
	});
}

test("/goal-clear while the agent works stops the turn", async (t) => {
	const cwd = tempDir("goal-clear-busy-");
	t.after(() => removeDir(cwd));
	let stopped = 0;
	const h = createExtensionHarness({ cwd, hasUI: true, mode: "tui", ui: { select: async (_title: string, options: string[]) => options[1] } });
	await h.sessionStart();
	await h.runCommand("goal-direct", "Ship it");
	Object.assign(h.ctx, { isIdle: () => false, abort: () => void stopped++ });
	await h.runCommand("goal-clear");
	assert.equal(h.core.state.goal, null);
	assert.equal(stopped, 1);
	await h.emit("session_shutdown", {});
});
