/**
 * For runs nobody watches: `pi -p`, `--mode json` and `--mode rpc`, usually driven
 * by a script or another agent. Loaded only in those modes. See docs/agents.md.
 *
 * - `-p` and JSON show what goal commands say, hold the process while the goal
 *   runs, and exit with a code for how it ended.
 * - JSON and RPC get a `pi-goal-state` session entry whenever goal work settles.
 *   Entries are never sent to the model.
 */
import { writeSync } from "node:fs";
import { stripVTControlCharacters } from "node:util";
import type { ExtensionAPI, ExtensionContext } from "@earendil-works/pi-coding-agent";
import type { GoalRecord } from "./goal-record.ts";
import { waitForTurn } from "./goal-draft-start.ts";
import { canContinueAfterTurn } from "./goal-format.ts";

const GOAL_RUN_STATE_ENTRY = "pi-goal-state";
/** Exit code of a `-p` or JSON run that worked on a goal. 1 stays Pi's own "something failed". */
const EXIT_CODES: Record<GoalRecord["status"], number> = { complete: 0, blocked: 3, paused: 4, budget_limited: 5, active: 6 };
/** Commands that can start goal work. */
const STARTS_WORK = new Set(["goal-direct", "sisyphus-direct", "goal-resume", "goal-focus"]);

/** `next` is what happens without any input: another turn, a timed or signalled wait, or nothing. */
interface GoalRunState { v: 1; goalId: string; status: GoalRecord["status"] | "none"; next: "turn" | "wait" | "none"; reason?: string }

function runState(goal: GoalRecord): GoalRunState {
	const phase = goal.scheduler?.phase;
	const next = goal.status !== "active" || !goal.autoContinue ? "none"
		: phase === "waiting" ? "wait"
		: phase === "ready" || phase === "claimed" || phase === "running" ? "turn" : "none";
	return { v: 1, goalId: goal.id, status: goal.status, next, ...(goal.pauseReason && goal.status !== "complete" ? { reason: goal.pauseReason } : {}) };
}

/** Real stdout for a `-p` run: Pi points `process.stdout` at stderr there. JSON keeps stdout for its events. */
function print(ctx: ExtensionContext, message: string): void {
	// The status panel is drawn for a screen: drop its colours and padding.
	const text = stripVTControlCharacters(message).replace(/[ \t]+$/gm, "");
	try {
		if (ctx.mode === "print") { writeSync(1, `${text}\n`); return; }
	} catch { /* a full or closed pipe: fall back to stderr */ }
	process.stderr.write(`${text}\n`);
}

export function createGoalHeadless(pi: Pick<ExtensionAPI, "appendEntry">, current: () => GoalRecord | null) {
	/** The last goal seen. It outlives archiving, which takes a finished goal out of focus. */
	let last: GoalRunState | undefined;
	/** The goal as this run found it. One that is left as it was does not decide the exit code. */
	const found = current();
	let turned = false;
	let sent = "";

	const see = (): void => {
		const goal = current();
		if (goal) last = runState(goal);
		else if (last && last.status !== "complete") last = { v: 1, goalId: last.goalId, status: "none", next: "none" };
	};
	/** A turn ran, or a command tried to start one. */
	const ran = (): void => {
		turned = true;
		see();
	};
	/** Says nothing while a turn is running, so `next: "none"` means the run is over. */
	const report = (ctx: ExtensionContext): void => {
		see();
		if (!ctx.isIdle()) return;
		if (ctx.mode === "print" || !last) return;
		const key = JSON.stringify(last);
		if (key === sent) return;
		sent = key;
		pi.appendEntry(GOAL_RUN_STATE_ENTRY, last);
	};

	return {
		ran,
		report,
		/** Runs a goal command so that a one-shot run shows its messages and waits for the work it starts. */
		async command(id: string, args: string, ctx: ExtensionContext, run: (args: string, ctx: ExtensionContext) => Promise<void>): Promise<void> {
			if (canContinueAfterTurn(ctx)) { await run(args, ctx); report(ctx); return; }
			const shown = Object.create(ctx, { ui: { value: { ...ctx.ui, notify: (message: string) => print(ctx, message) } } }) as ExtensionContext;
			await run(args, shown);
			const goal = current();
			if (STARTS_WORK.has(id) && goal && runState(goal).next === "turn") {
				ran();
				await waitForTurn(ctx);
			}
			report(ctx);
		},
		/** At exit: say how the goal ended and set the exit code. */
		finish(ctx: ExtensionContext): void {
			if (canContinueAfterTurn(ctx)) return;
			see();
			if (!turned || !last || last.status === "none") return;
			if (last.status !== "active" && found?.id === last.goalId && found.status === last.status) return;
			const how = last.status === "active" ? (last.next === "wait" ? "waiting" : "still active") : last.status.replace("_", " ");
			print(ctx, `Goal ${last.goalId}: ${how}${last.reason ? `. ${last.reason}` : ""}`);
			process.exitCode = EXIT_CODES[last.status];
		},
	};
}

export type GoalHeadless = ReturnType<typeof createGoalHeadless>;
