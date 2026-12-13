import { safeIdPart } from "./goal-record.ts";
import type { OracleAdvice } from "./goal-oracle.ts";

/**
 * The follow-up marker the Oracle arms after it gives advice. It lives apart
 * from the Oracle so the event handlers can check it without loading the Oracle.
 */

export interface ArmedAdvice {
	goalId: string;
	fingerprint: string;
	adviceId: string;
	text: string;
}

const armedByGoalId = new Map<string, ArmedAdvice>();

export function armOracleAdvice(goalId: string, fingerprint: string, advice: OracleAdvice): string {
	const adviceId = `${fingerprint}-${safeIdPart(advice.alternatives[advice.recommendedIndex]?.title ?? "advice").slice(0, 24)}`;
	const recommended = advice.alternatives[advice.recommendedIndex]!;
	armedByGoalId.set(goalId, {
		goalId,
		fingerprint,
		adviceId,
		text: [
			"Oracle suggested an alternative path:",
			`${recommended.title} — ${recommended.rationale}`,
			"Steps:",
			...recommended.steps.map((s, i) => `  ${i + 1}. ${s}`),
			recommended.expectedEvidence.length > 0 ? `Expected evidence: ${recommended.expectedEvidence.join("; ")}` : "",
			"Attempt this path before reporting blocked again.",
		].filter(Boolean).join("\n"),
	});
	return adviceId;
}

export function hasPendingOracleAdviceForFocusedGoal(goalId: string): boolean {
	return armedByGoalId.has(goalId);
}

/** Consume the armed marker after a meaningful work attempt. */
export function consumeOracleFollowupMarker(goalId: string): ArmedAdvice | undefined {
	const armed = armedByGoalId.get(goalId);
	armedByGoalId.delete(goalId);
	return armed;
}
