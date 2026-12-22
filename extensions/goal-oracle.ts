/**
 * Issue #26 — opt-in read-only Blocker Oracle.
 *
 * A cheap executor can benefit from ONE stronger, read-only consultation
 * before giving up and asking the user. Hard safety properties (plan §64):
 *
 *   - disabled by default; requires an explicit resolvable provider/model;
 *   - invoked only through a valid update_goal({status:"blocked"}) request;
 *   - the nested session gets ONLY read/grep/find/ls + a structured submit
 *     tool — no write/edit/bash, ever;
 *   - one successful consultation per blocker fingerprint (usage, timestamps,
 *     and revision never change the fingerprint);
 *   - actionable advice keeps the goal ACTIVE and arms a follow-up marker;
 *     blocking is only permitted after a meaningful work attempt or when the
 *     Oracle concludes needs_human/insufficient_context;
 *   - every phase is durably recorded in the ledger with bounded payloads.
 */

import { Type } from "typebox";
import { createHash } from "node:crypto";

import type { ExtensionContext } from "@earendil-works/pi-coding-agent";

import type { ResolvedGoalOracleSettings } from "./settings/schema.ts";
import type { ArmedAdvice } from "./goal-oracle-marker.ts";
import { type GoalRecord } from "./goal-record.ts";

function escapePromptPayload(value: string): string {
	return value.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
}

// ── blocker fingerprint ─────────────────────────────────────────────────────

function normalizeBlockerReason(reason: string): string {
	return reason.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").trim();
}

/** Stable short hash over task-tree shape + contracts (not usage/timestamps). */
function taskStateFingerprint(goal: GoalRecord): string {
	const lines: string[] = [];
	const walk = (tasks: NonNullable<GoalRecord["taskList"]>["tasks"], depth: number): void => {
		for (const t of tasks) {
			lines.push(`${depth}:${t.id}:${t.status}:${t.verificationContract ?? ""}`);
			if (t.subtasks) walk(t.subtasks, depth + 1);
		}
	};
	if (goal.taskList) walk(goal.taskList.tasks, 0);
	return createHash("sha256").update(lines.join("|")).digest("hex").slice(0, 16);
}

interface BlockerFingerprintInput {
	goalId: string;
	objectiveHash: string;
	verificationContractHash: string;
	taskStateHash: string;
	currentTaskId?: string;
	normalizedReason: string;
}

/**
 * Distinguishes materially different blockers without changing when usage,
 * elapsed time, or revision counters change.
 */
export function buildBlockerFingerprint(goal: GoalRecord, reason: string): string {
	const input: BlockerFingerprintInput = {
		goalId: goal.id,
		objectiveHash: createHash("sha256").update(goal.objective).digest("hex").slice(0, 16),
		verificationContractHash: createHash("sha256").update(goal.verificationContract ?? "").digest("hex").slice(0, 16),
		taskStateHash: taskStateFingerprint(goal),
		currentTaskId: goal.currentTaskId,
		normalizedReason: normalizeBlockerReason(reason),
	};
	return createHash("sha256").update(JSON.stringify(input)).digest("hex").slice(0, 24);
}

// ── ledger reconstruction ───────────────────────────────────────────────────

export interface OracleConsultState {
	result?: { adviceId: string; disposition: "actionable" | "needs_human" | "insufficient_context"; summary: string };
	failedAttempts: number;
	lastFailure?: { errorCode: "config" | "provider" | "aborted" | "invalid_output"; message: string };
	followupAttempted: boolean;
}

// ── structured advice + isolated session ────────────────────────────────────

export const ORACLE_SYSTEM_PROMPT = "You are a read-only blocker adviser. Inspect evidence and suggest concrete alternative paths. Never modify files or decide goal outcomes. Return advice through submit_goal_oracle_advice.";

export const OracleAdviceSchema = Type.Object({
	diagnosis: Type.String({ maxLength: 2000 }),
	alternatives: Type.Array(
		Type.Object({
			title: Type.String({ maxLength: 200 }),
			rationale: Type.String({ maxLength: 1000 }),
			steps: Type.Array(Type.String({ maxLength: 400 }), { minItems: 1, maxItems: 8 }),
			expectedEvidence: Type.Array(Type.String({ maxLength: 400 }), { maxItems: 8 }),
		}),
		{ minItems: 1, maxItems: 4 },
	),
	recommendedIndex: Type.Integer({ minimum: 0, maximum: 3 }),
	unresolvedQuestions: Type.Array(Type.String({ maxLength: 400 }), { maxItems: 6 }),
	disposition: Type.Union([
		Type.Literal("actionable"),
		Type.Literal("needs_human"),
		Type.Literal("insufficient_context"),
	]),
});

export type OracleAdvice = {
	diagnosis: string;
	alternatives: Array<{ title: string; rationale: string; steps: string[]; expectedEvidence: string[] }>;
	recommendedIndex: number;
	unresolvedQuestions: string[];
	disposition: "actionable" | "needs_human" | "insufficient_context";
};

export type OracleRunResult =
	| { ok: true; advice: OracleAdvice; tokens: number }
	| { ok: false; errorCode: "config" | "provider" | "aborted" | "invalid_output"; message: string; tokens?: number };

export function buildBlockerOraclePrompt(args: {
	goal: GoalRecord;
	reason: string;
	attemptedActions: string[];
	recentEvidence: string;
}): string {
	const g = args.goal;
	return [
		"You are a read-only blocker adviser.",
		"Find concrete alternative paths. Do not mutate files.",
		"Do not mark the goal complete or blocked.",
		"Return advice only through submit_goal_oracle_advice.",
		"",
		"<objective>",
		escapePromptPayload(g.objective),
		"</objective>",
		g.verificationContract?.trim() ? `<verification_contract>\n${escapePromptPayload(g.verificationContract.trim())}\n</verification_contract>` : "",
		`<blocker_reason>\n${escapePromptPayload(args.reason)}\n</blocker_reason>`,
		args.attemptedActions.length > 0 ? `<attempted_actions>\n${args.attemptedActions.map((a) => `- ${a}`).join("\n")}\n</attempted_actions>` : "",
		args.recentEvidence.trim() ? `<recent_evidence>\n${escapePromptPayload(args.recentEvidence.slice(0, 2000))}\n</recent_evidence>` : "",
		"",
		"Inspect relevant files with read-only tools before advising when needed.",
	].filter(Boolean).join("\n\n");
}

/** Validate untrusted submitted advice against the bounded schema semantics. */
export function validateAdvice(value: unknown): OracleAdvice | { error: string } {
	const raw = value as Record<string, unknown> | null;
	if (!raw || typeof raw !== "object") return { error: "advice must be an object" };
	if (typeof raw.diagnosis !== "string" || !raw.diagnosis.trim()) return { error: "diagnosis required" };
	if (!Array.isArray(raw.alternatives) || raw.alternatives.length < 1 || raw.alternatives.length > 4) {
		return { error: "1-4 alternatives required" };
	}
	for (const alt of raw.alternatives as Array<Record<string, unknown>>) {
		if (typeof alt.title !== "string" || typeof alt.rationale !== "string") return { error: "alternative title/rationale required" };
		if (!Array.isArray(alt.steps) || alt.steps.length < 1 || alt.steps.some((s) => typeof s !== "string")) return { error: "steps must be non-empty strings" };
		// Some models send a sentence where a list belongs.
		alt.expectedEvidence = [alt.expectedEvidence ?? []].flat();
	}
	if (typeof raw.recommendedIndex !== "number" || raw.recommendedIndex < 0 || raw.recommendedIndex >= (raw.alternatives as unknown[]).length) {
		return { error: "recommendedIndex out of range" };
	}
	if (raw.disposition !== "actionable" && raw.disposition !== "needs_human" && raw.disposition !== "insufficient_context") {
		return { error: "disposition must be actionable|needs_human|insufficient_context" };
	}
	return value as OracleAdvice;
}

/** Resolve the EXPLICIT Oracle model; provider-only or missing config is refused. */
export function resolveOracleModel(
	ctx: ExtensionContext,
	settings: ResolvedGoalOracleSettings,
): { ok: true; model: unknown } | { ok: false; message: string } {
	if (!settings.provider || !settings.model) {
		return {
			ok: false,
			message: "The blocker Oracle is enabled but not fully configured: set both oracle.provider and oracle.model in settings. The executor model is NOT used silently.",
		};
	}
	const found = (ctx.modelRegistry as unknown as { find?: (provider: string, id: string) => unknown })?.find?.(settings.provider, settings.model);
	if (!found) {
		return { ok: false, message: `Configured Oracle model not found: ${settings.provider}/${settings.model}.` };
	}
	return { ok: true, model: found };
}

export { armOracleAdvice, consumeOracleFollowupMarker, hasPendingOracleAdviceForFocusedGoal } from "./goal-oracle-marker.ts";

export function renderActionableOracleAdvice(advice: OracleAdvice): string {
	const recommended = advice.alternatives[advice.recommendedIndex]!;
	return [
		`Oracle diagnosis: ${advice.diagnosis}`,
		`Recommended alternative: ${recommended.title} — ${recommended.rationale}`,
		...recommended.steps.map((s, i) => `  ${i + 1}. ${s}`),
		"Try this path before calling update_goal({status:\"blocked\"}) again.",
	].join("\n");
}

export function renderOracleAdviceReminder(armed: ArmedAdvice): string {
	return `${armed.text}\n(The same blocker fingerprint already received Oracle advice; no new consultation will run until you attempt it.)`;
}
