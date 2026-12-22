/** The blocker Oracle's consultation: an isolated read-only pi session. Its prompt and rules are in goal-oracle.ts. */

import { SessionManager, SettingsManager, type ExtensionContext } from "@earendil-works/pi-coding-agent";
import { assistantTurnTokens } from "./goal-messages.ts";
import {
	buildBlockerOraclePrompt,
	ORACLE_SYSTEM_PROMPT,
	OracleAdviceSchema,
	resolveOracleModel,
	validateAdvice,
	type OracleAdvice,
	type OracleRunResult,
} from "./goal-oracle.ts";
import type { GoalRecord } from "./goal-record.ts";
import type { ResolvedGoalOracleSettings } from "./settings/schema.ts";
import { defineTool } from "./goal-tool-specs.ts";
import { inTurn } from "./goal-startup.ts";

/**
 * Run ONE isolated read-only Oracle consultation. `createSession` is
 * injectable for tests (same seam as the completion auditor).
 */
export async function runBlockerOracle(args: {
	ctx: ExtensionContext;
	goal: GoalRecord;
	reason: string;
	attemptedActions: string[];
	settings: ResolvedGoalOracleSettings;
	recentEvidence: string;
	signal?: AbortSignal;
	createSession?: (...args: unknown[]) => Promise<{ session: OracleSessionFactory }>;
}): Promise<OracleRunResult> {
	const model = resolveOracleModel(args.ctx, args.settings);
	if (!model.ok) return { ok: false, errorCode: "config", message: model.message };

	const submitted: { settled: boolean; advice?: OracleAdvice } = { settled: false };
	const submitTool = defineTool({
		name: "submit_goal_oracle_advice",
		label: "Submit Oracle Advice",
		description: "Submit your structured blocker advice. This is the ONLY way to return a result.",
		promptSnippet: "Submit structured advice via submit_goal_oracle_advice.",
		parameters: OracleAdviceSchema,
		async execute(_toolCallId, params) {
			const validated = validateAdvice(params);
			if ("error" in validated) {
				return { content: [{ type: "text", text: `Invalid advice: ${validated.error}` }], details: {} };
			}
			submitted.advice = validated;
			submitted.settled = true;
			return { content: [{ type: "text", text: "Advice recorded." }], details: {} };
		},
	});

	let tokens = 0;
	try {
		// Loaded here: the auditor code is only needed once something is consulted.
		const { assistantError, childSessionResources, disposeChildSession, resolveAuditorSessionModelOptions } = await inTurn(() => import("./goal-auditor.ts"));
		const createSession = args.createSession ?? (await import("@earendil-works/pi-coding-agent")).createAgentSession as unknown as (...sessionArgs: unknown[]) => Promise<{ session: OracleSessionFactory }>;
		// Read-only tool profile: NO bash/write/edit is exposed to the Oracle.
		const { session } = await createSession({
			cwd: args.ctx.cwd,
			model: model.model,
			thinkingLevel: args.settings.thinkingLevel,
			...resolveAuditorSessionModelOptions(args.ctx),
			sessionManager: SessionManager.inMemory(args.ctx.cwd),
			settingsManager: SettingsManager.inMemory({ compaction: { enabled: false } }),
			...await childSessionResources(args.ctx.cwd, args.settings.projectResources, ORACLE_SYSTEM_PROMPT),
			tools: ["read", "grep", "find", "ls", "submit_goal_oracle_advice"],
			customTools: [submitTool],
		});

		let providerError: string | undefined;
		const unsubscribe = session.subscribe?.((event) => {
			const raw = event as { type?: string; message?: unknown };
			if (raw.type === "message_end") {
				tokens += assistantTurnTokens(raw.message);
				providerError = assistantError(raw.message, providerError);
			}
		});
		const abort = () => session.abort();
		args.signal?.addEventListener("abort", abort, { once: true });
		try {
			if (args.settings.projectResources) await session.bindExtensions?.({});
			if (args.signal?.aborted) return { ok: false, errorCode: "aborted", message: "Oracle consultation aborted.", tokens };
			await session.prompt(buildBlockerOraclePrompt({
				goal: args.goal,
				reason: args.reason,
				attemptedActions: args.attemptedActions.slice(0, 8),
				recentEvidence: args.recentEvidence,
			}));
		} finally {
			args.signal?.removeEventListener("abort", abort);
			unsubscribe?.();
			await disposeChildSession(session);
		}

		if (args.signal?.aborted) return { ok: false, errorCode: "aborted", message: "Oracle consultation aborted.", tokens };
		if (!submitted.settled || !submitted.advice) {
			if (providerError) return { ok: false, errorCode: "provider", message: providerError, tokens };
			return { ok: false, errorCode: "invalid_output", message: "Oracle returned no structured advice.", tokens };
		}
		return { ok: true, advice: submitted.advice, tokens };
	} catch (error) {
		if (args.signal?.aborted) return { ok: false, errorCode: "aborted", message: "Oracle consultation aborted.", tokens };
		return { ok: false, errorCode: "provider", message: error instanceof Error ? error.message : String(error), tokens };
	}
}

type OracleSessionFactory = {
	prompt: (promptText: string) => Promise<void>;
	abort: () => void;
	dispose?: () => void;
	extensionRunner?: { hasHandlers?: (event: string) => boolean; emit?: (event: never) => Promise<unknown> };
	bindExtensions?: (bindings: Record<string, never>) => Promise<void>;
	subscribe?: (listener: (event: unknown) => void) => () => void;
};
