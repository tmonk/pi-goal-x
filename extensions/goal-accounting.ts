/**
 * GoalAccounting — serialized, idempotent token/time accounting.
 *
 * One instance per extension. `begin(goalId)` starts a session for an active
 * goal; `charge()` computes the elapsed seconds since the last charge and the
 * completed-turn tokens, then advances the baseline so repeated calls never
 * double-charge the same wall-clock interval. `liveSeconds()` is a read-only
 * display helper that does not mutate state.
 *
 * Also exposes the token-budget helpers used by the runtime to detect the
 * one-time `budget_limited` transition.
 */

interface AccountingCharge {
	tokens: number;
	seconds: number;
}

interface BudgetLike {
	tokenBudget?: number;
	usage: { tokensUsed: number };
}

export class GoalAccounting {
	private activeGoalId: string | null = null;
	private lastAccountedAt: number | null = null;
	/** The goal that was being timed when accounting stopped, so its last turn can still be billed. */
	private stoppedGoalId: string | null = null;

	/** Start accounting for a goal id (or clear when null). */
	begin(goalId: string | null): void {
		this.activeGoalId = goalId;
		this.lastAccountedAt = goalId ? Date.now() : null;
		this.stoppedGoalId = null;
	}

	/** Stop timing. The goal stays remembered until `takeStopped` or the next `begin`. */
	clear(): void {
		if (this.activeGoalId) this.stoppedGoalId = this.activeGoalId;
		this.activeGoalId = null;
		this.lastAccountedAt = null;
	}

	/** Stop timing and forget everything: no goal is owed anything. */
	reset(): void {
		this.clear();
		this.stoppedGoalId = null;
	}

	/** True once if accounting stopped for this goal during the current turn. */
	takeStopped(goalId: string): boolean {
		const hit = this.stoppedGoalId === goalId;
		this.stoppedGoalId = null;
		return hit;
	}

	get goalId(): string | null {
		return this.activeGoalId;
	}

	/** True when accounting is active for exactly this goal. */
	isActiveFor(goalId: string): boolean {
		return this.activeGoalId === goalId && this.lastAccountedAt !== null;
	}

	/**
	 * Serialized idempotent charge: returns the tokens + whole elapsed seconds
	 * accumulated since the previous charge, then advances the baseline to
	 * `now`. Calling again immediately afterwards yields 0 seconds (never
	 * double-charges the same interval).
	 */
	charge(opts: { now?: number; completedTurnTokens?: number } = {}): AccountingCharge {
		const now = opts.now ?? Date.now();
		const elapsedSeconds = this.lastAccountedAt === null
			? 0
			: Math.max(0, Math.floor((now - this.lastAccountedAt) / 1000));
		this.lastAccountedAt = now;
		const tokens = Math.max(0, Math.trunc(opts.completedTurnTokens ?? 0));
		return { tokens, seconds: elapsedSeconds };
	}

	/** Live elapsed whole seconds for display; does not advance the baseline. */
	liveSeconds(now = Date.now()): number {
		if (this.lastAccountedAt === null) return 0;
		return Math.max(0, Math.floor((now - this.lastAccountedAt) / 1000));
	}
}

/** Remaining token budget, or null when no budget is set. */
export function budgetRemaining(goal: BudgetLike): number | null {
	if (typeof goal.tokenBudget !== "number" || !Number.isFinite(goal.tokenBudget) || goal.tokenBudget <= 0) {
		return null;
	}
	const used = Math.max(0, Math.floor(goal.usage.tokensUsed));
	return Math.max(0, Math.floor(goal.tokenBudget - used));
}

/** True when a budget is set and accounted usage has reached it. */
export function budgetReached(goal: BudgetLike): boolean {
	const remaining = budgetRemaining(goal);
	return remaining !== null && remaining === 0;
}

/** Token-budget description for display/steering text. */
export function budgetLine(goal: BudgetLike): string | null {
	const remaining = budgetRemaining(goal);
	if (remaining === null) return null;
	const used = Math.floor(goal.usage.tokensUsed);
	return `token budget: ${used}/${Math.floor(goal.tokenBudget ?? 0)} used, ${remaining} remaining`;
}

/** Agent-facing accounting must never read as current context occupancy. */
export function modelBudgetLine(goal: BudgetLike): string | null {
	const line = budgetLine(goal);
	return line ? `Lifetime ${line} (spending cap, not context capacity)` : null;
}

export interface GoalContextUsage { tokens: number | null; contextWindow: number }

/** A point-in-time observation; older retained observations are historical. */
export function contextUsageLine(usage?: GoalContextUsage): string {
	if (!usage || usage.tokens === null || !Number.isFinite(usage.tokens) || usage.tokens < 0
		|| !Number.isFinite(usage.contextWindow) || usage.contextWindow <= 0) return "Context snapshot: unavailable";
	return `Context snapshot: ${Math.round(usage.tokens)}/${Math.round(usage.contextWindow)} tokens (${Math.round(100 * usage.tokens / usage.contextWindow)}%)`;
}
