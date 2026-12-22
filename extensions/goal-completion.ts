import {randomUUID} from "node:crypto";
import type { AgentToolResult, ExtensionContext } from "@earendil-works/pi-coding-agent";
import {GOAL_AUDIT_ENTRY, detailedSummary, goalDetails} from "./goal-format.ts";
import {auditorReportText, buildCompletionReport, buildTaskSummary, taskCompletionBlockWarning, validateGoalCompletion} from "./goal-policy.ts";
import { loadGoalSettings } from "./settings/resolve.ts";
import type {GoalAuditorResult} from "./goal-auditor.ts";
import {nowIso, type GoalRecord} from "./goal-record.ts";
import {latestEventsForGoal, latestSettledAuditorResultForGoal, goalRuntimeEvents, type GoalLedgerEvent} from "./goal-ledger.ts";
import {mergeGoalPromptFromDisk} from "./storage/goal-files.ts";
import {extractVerifyCommand, isVerifyCommandTrusted, runVerifyCommand, settingsVerify} from "./goal-verify-command.ts";
import * as path from "node:path";
import {isStaleExtensionContextError} from "./goal-session-safety.ts";
import {goalStorageContext} from "./storage/goal-root.ts";
import type { ActiveGoalAudit } from "./goal-session-state.ts";
import type {
	GoalAuditQueue,
	GoalAuditStateAccess,
	GoalDependencies,
	GoalDiskSync,
	GoalFocusedGoalAccess,
	GoalModalAccess,
	GoalOperationGuard,
	GoalProgressCharge,
	GoalRecordWriter,
	GoalRunningGoal,
	GoalTurnStopMarker,
	GoalUiRefresh,
	ServiceSlice,
} from "./goal-core-types.ts";
import { inTurn } from "./goal-startup.ts";

/** What the completion flow and its audit read and change. */
export type GoalCompletionCore = GoalFocusedGoalAccess &
	GoalOperationGuard &
	GoalModalAccess &
	GoalAuditStateAccess &
	GoalAuditQueue &
	GoalDependencies &
	GoalUiRefresh &
	GoalDiskSync &
	GoalRunningGoal &
	GoalTurnStopMarker &
	GoalRecordWriter &
	GoalProgressCharge &
	ServiceSlice<"flushForAudit">;

type CompletionOptions = {
	goal: GoalRecord;
	focus: {goalId: string; revision: number};
	auditorReport?: string;
	skipped?: string;
	userBypass?: boolean;
};

/** One completion transaction, using current usage and the audited disk revision. */
function commitCompletion(core: GoalCompletionCore, ctx: ExtensionContext, opts: CompletionOptions): AgentToolResult<unknown> {
	if (!core.state.isTokenCurrent(opts.focus)) return core.state.cancelledResult("Goal completion", opts.focus);
	core.reconcileFocusedGoalFromDisk(ctx);
	if (core.state.goal?.revision !== opts.goal.revision) return {
		content: [{type: "text", text: "Goal completion failed: the goal changed during the audit. Recheck the current requirements and retry."}],
		details: goalDetails(core.state.goal), terminate: false,
		};
	core.progress.charge(ctx);
	let result;
	try {
		result = core.goalService.apply(ctx, {
			reconcile: false, focusToken: opts.focus,
			mutate: current => ({...current, status: "complete", stopReason: "agent", updatedAt: nowIso()}),
			});
	} catch (error) {result = {ok: false as const, message: error instanceof Error ? error.message : String(error)};}
	if (!result.ok) return {
		content: [{type: "text", text: `Goal completion failed: ${result.message}. The goal was not completed.`}],
		details: goalDetails(core.state.goal), terminate: false,
		};
	core.runtime.markTurnStopped(result.goal.id);
	core.updateUI(ctx);
	const report = buildCompletionReport({detailedSummary: detailedSummary(core.state.goal), auditorReport: opts.auditorReport, auditSkippedReason: opts.skipped, taskSummary: core.state.goal?.taskList ? buildTaskSummary(core.state.goal.taskList) : null});
	return {content: [{type: "text", text: report + (opts.userBypass ? "\n\nThe goal is complete. Provide a final summary of what was accomplished." : "")}], details: goalDetails(core.state.goal), ...(opts.userBypass ? {} : {terminate: true})};
}

/**
 * Bills the audit's tokens to the goal, whatever the verdict. Charging saves the goal and so bumps its
 * revision; the completion check must still see only changes made by someone else during the audit.
 */
function chargeAuditTokens(core: GoalCompletionCore, ctx: ExtensionContext, target: GoalRecord, tokens = 0): GoalRecord {
	const before = core.state.goal;
	if (!before || before.id !== target.id || tokens <= 0) return target;
	core.progress.chargeTokens(ctx, tokens);
	const after = core.state.goal;
	return after && before.revision === target.revision ? {...target, revision: after.revision} : target;
}

/** Capture one audit owner; every outcome and callback belongs to that owner. */
export async function runGoalCompletionFlow(core: GoalCompletionCore, ctx: ExtensionContext, completionSummary?: string, signal?: AbortSignal): Promise<AgentToolResult<unknown>> {
	const flushError = core.goalService.flushForAudit(ctx);
	if (flushError) return {content: [{type: "text", text: flushError}], details: goalDetails(core.state.goal)};
	core.reconcileFocusedGoalFromDisk(ctx);
	const gate = validateGoalCompletion({goal: core.state.goal, runningGoalId: core.runningGoalId});
	if (!gate.ok) return {content: [{type: "text", text: gate.message}], details: goalDetails(core.state.goal)};
	if (!core.state.goal) throw new Error("Goal disappeared during completion validation.");
	const settings = loadGoalSettings(ctx.cwd);
	const warning = !settings.disableTasks && core.state.goal.taskList ? taskCompletionBlockWarning(core.state.goal.taskList) : null;
	if (warning) return {content: [{type: "text", text: warning}], details: goalDetails(core.state.goal)};

	let target = mergeGoalPromptFromDisk(ctx, core.state.goal);
	const focus = core.state.focusToken(target.id);
	const storage = goalStorageContext(ctx);
	// Effective settings (global, project and environment), the same ones the auditor itself runs with.
	const config = settings;
	const label = config.provider || config.model || config.thinkingLevel
		? `${config.provider ?? "default"}/${config.model ?? "default"}${config.thinkingLevel ? `:${config.thinkingLevel}` : ""}` : "default";
	const auditId = randomUUID();
	const append = (event: GoalLedgerEvent) => core.goalService.appendEvents(storage, [event], {immediate: true});
	const message = (phase: string, text: string, auditor = label) => core.auditMessages.enqueue(ctx, {customType: GOAL_AUDIT_ENTRY, content: text, display: true, details: {phase, goalId: target.id, auditor}});
	const cancelled = () => core.state.cancelledResult("Goal completion", focus);
	const persistenceError = (): AgentToolResult<unknown> => ({isError: true, content: [{type: "text", text: "The audit outcome could not be persisted. The goal remains open; inspect the storage diagnostic and retry."}], details: goalDetails(core.state.goal), terminate: false});
	append({type: "completion_requested", goalId: target.id, at: nowIso()});
	core.state.activeAudit?.cancel("A newer completion attempt replaced this audit.");

	// Verify commands run first: the goal's own, then the `verify` setting. A failure rejects the completion without spending an audit.
	let verifyNote: string | undefined;
	const checks: Array<{command: string; ok: boolean; exitCode: number | null; timedOut: boolean; output: string}> = [];
	const check = async (command: string): Promise<AgentToolResult<unknown> | undefined> => {
		ctx.ui.notify(`Running verify command: ${command}`, "info");
		const result = await (core.dependencies.runVerify ?? runVerifyCommand)(ctx.cwd, command, undefined, signal);
		if (signal?.aborted) {
			// With the default key, Escape also pauses the goal, so say what is true now.
			const status = core.state.goal?.status ?? "active";
			return {content: [{type: "text", text: `Verify command cancelled. ${status === "active" ? "The goal remains active." : `The goal is ${status}.`}`}], details: goalDetails(core.state.goal)};
		}
		checks.push({command, ok: result.ok, exitCode: result.exitCode, timedOut: result.timedOut, output: result.output});
		if (!result.ok) {
			const how = result.timedOut ? "timed out" : `exited with code ${result.exitCode}`;
			return {content: [{type: "text", text: `Goal completion rejected: the verify command \`${command}\` ${how}. Fix the problem and request completion again.\n\n${result.output || "(no output)"}`}], details: goalDetails(core.state.goal)};
		}
		verifyNote = `${verifyNote ? `${verifyNote}\n` : ""}The verify command \`${command}\` passed (exit 0). Output tail:\n${result.output || "(no output)"}`;
	};
	const verifyCommand = settings.disableContracts ? undefined : extractVerifyCommand(target.verificationContract);
	if (verifyCommand) {
		if (!isVerifyCommandTrusted(ctx.cwd, verifyCommand)) {
			ctx.ui.notify(`The verify command in this goal was not confirmed on this machine, so it was not run: ${verifyCommand}`, "warning");
		} else {
			const rejected = await check(verifyCommand);
			if (rejected) return rejected;
		}
	}
	const listed = settings.disableContracts ? undefined : settingsVerify(ctx.cwd);
	if (listed && !listed.trusted) ctx.ui.notify(`The verify commands in the project settings were not confirmed on this machine, so they were not run: ${listed.commands.join(", ")}`, "warning");
	else for (const command of listed?.commands ?? []) {
		if (checks.some(done => done.command === command)) continue;
		const rejected = await check(command);
		if (rejected) return rejected;
	}

	// Your module may decide here: block the completion, or approve it without a model audit.
	let moduleNotes: string[] = [];
	let moduleApproval: string | undefined;
	const hooks = settings.module ? await inTurn(() => import("./goal-hooks.ts")) : undefined;
	const hookContext = async () => ({goal: await hooks!.hookGoal(core, ctx, target.id, target.objective), cwd: ctx.cwd});
	if (hooks) {
		const outcome = await hooks.runDecisionHooks(settings.module, "beforeComplete", (await hookContext()).goal, {cwd: ctx.cwd, verify: checks});
		if (outcome.block) return {content: [{type: "text", text: `Goal completion rejected by your module: ${outcome.block}`}], details: goalDetails(core.state.goal)};
		moduleNotes = outcome.notes;
		moduleApproval = outcome.approve;
	}
	if (moduleApproval) {
		const model = [settings.module].flat().map(file => path.basename(file!)).join(", ");
		if (!append({type: "audit_started", auditId, goalId: target.id, provider: "module", model, at: nowIso()})
			|| !append({type: "audit_result", auditId, goalId: target.id, verdict: "approved", report: moduleApproval, at: nowIso()})) return persistenceError();
		core.view.setAuditResult("approved", moduleApproval);
		message("approved", `Your module approved this completion without a model audit.\n\n${moduleApproval}`, "module");
		return commitCompletion(core, ctx, {goal: target, focus, auditorReport: moduleApproval});
	}

	const skipReason = target.skipAuditor ? "per-goal auditor disabled" : config.disabled ? "auditor disabled in settings" : undefined;
	if (skipReason) {
		if (!append({type: "audit_skipped", auditId, goalId: target.id, reason: "disabled", provider: config.provider, model: config.model, thinkingLevel: config.thinkingLevel, at: nowIso()})) return persistenceError();
		message("skipped", `Goal completed — ${skipReason}.`);
		return commitCompletion(core, ctx, {goal: target, focus, skipped: skipReason});
	}

	const run: ActiveGoalAudit = {
		controller: new AbortController(), phase: "running",
		cancel: reason => {
			if (run.phase === "settling" || run.phase === "settled") return;
			run.controller.abort();
			settle({type: "audit_result", auditId, goalId: target.id, verdict: "error", report: reason, at: nowIso()});
		},
		};
	const current = () => core.state.activeAudit === run && core.state.isTokenCurrent(focus) && run.phase !== "settled";
	function settle(event: GoalLedgerEvent): boolean {
		if (run.phase === "settling" || run.phase === "settled") return false;
		run.phase = "settling";
		try {return append(event);}
		finally {
			run.phase = "settled";
			if (core.state.activeAudit === run) {
				core.state.activeAudit = null;
				core.view.stopAuditAnimation();
				core.view.auditProgress = null;
				core.view.widgetRef.current?.invalidate();
			}
		}
	}
	core.state.activeAudit = run;
	// A stop that does not come through the Escape key (RPC, another extension) reaches only the tool signal.
	const stopAudit = () => run.cancel("Audit aborted with the turn. The goal remains active.");
	signal?.addEventListener("abort", stopAudit, { once: true });
	try {
		if (!append({type: "audit_started", auditId, goalId: target.id, provider: config.provider, model: config.model, thinkingLevel: config.thinkingLevel, at: nowIso()})) {
			run.cancel("Audit could not start because its ledger entry failed.");
			return persistenceError();
		}
		if (signal?.aborted) { stopAudit(); return cancelled(); }
		message("started", `Auditor: I am starting the independent completion audit.\nGoal id: ${target.id}\nAuditor model: ${label}`);
		const startedAt = Date.now();
		core.view.clearAuditResult();
		core.view.auditProgress = {recentOutput: [], phase: "running", elapsedMs: 0, auditorLabel: label};
		core.view.stopAuditAnimation();
		core.view.auditAnimationTimer = setInterval(() => {
			if (!current() || !core.view.auditProgress) return;
			core.view.auditProgress.elapsedMs = Date.now() - startedAt;
			core.view.widgetRef.current?.invalidate();
		}, 80);
		core.view.auditAnimationTimer.unref?.();
		core.updateUI(ctx);
		const ledger = goalRuntimeEvents(storage, target.id);
		const tail = latestEventsForGoal(ledger, target.id, 8);
		const previous = latestSettledAuditorResultForGoal(ledger, target.id);
		let warmContext = tail.length ? `Recent goal events (from the shared ledger):\n${tail.map(e => `- ${e.at} ${e.type}${"taskId" in e ? ` (task ${e.taskId})` : ""}${"evidence" in e && e.evidence ? ` evidence: ${e.evidence}` : ""}`).join("\n")}` : null;
		if (verifyNote) warmContext = `${warmContext ?? ""}\n${verifyNote}`;
		if (moduleNotes.length) warmContext = `${warmContext ?? ""}\nNotes from your module:\n${moduleNotes.map(note => `- ${note}`).join("\n")}`;
		if (previous?.verdict === "disapproved") warmContext = `${warmContext ?? ""}\nPrevious rejection (verify whether resolved): ${previous.report.slice(0, 600)}`;
		let auditor: GoalAuditorResult;
		try {
			auditor = await core.dependencies.runCompletionAuditor!({ctx, goal: target, detailedSummary: detailedSummary(target), completionSummary: completionSummary?.trim() || undefined, settings, warmContext, signal: run.controller.signal, onProgress: progress => {
				if (!current() || run.phase !== "running") return;
				core.view.auditProgress = {...progress, elapsedMs: Date.now() - startedAt};
				core.view.widgetRef.current?.invalidate();
			}});
		} catch (error) {auditor = {approved: false, disapproved: false, output: "", error: error instanceof Error ? error.message : String(error)};}
		if (!current()) return cancelled();
		target = chargeAuditTokens(core, ctx, target, auditor.tokens);
		core.view.stopAuditAnimation();
		core.view.auditProgress = null;

		if (run.controller.signal.aborted || auditor.error === "Auditor aborted.") {
			run.phase = "awaiting-choice";
			core.updateUI(ctx);
			core.state.enterModal();
			let choice;
			try {choice = await (await inTurn(() => import("./widgets/goal-escape-dialog.ts"))).showEscapeDialog(ctx, target.objective);}
			finally {if (current()) core.state.exitModal();}
			if (!current()) return cancelled();
			if (choice === "complete_without_audit") {
				if (!settle({type: "audit_skipped", auditId, goalId: target.id, reason: "user_aborted", provider: config.provider, model: config.model, thinkingLevel: config.thinkingLevel, at: nowIso()})) return persistenceError();
				message("skipped", "Goal completed — user bypassed audit via Escape.");
				return commitCompletion(core, ctx, {goal: target, focus, skipped: "auditor bypassed (user pressed Escape during audit)", userBypass: true});
			}
			if (!settle({type: "audit_result", auditId, goalId: target.id, verdict: "error", report: "Audit aborted — the goal remains active and work continues.", at: nowIso()})) return persistenceError();
			core.updateUI(ctx);
			return {content: [{type: "text", text: "Audit aborted — the goal remains active and work continues."}], details: goalDetails(core.state.goal)};
		}
		// Your module may make the verdict stricter or add notes. It can never turn a rejection into an approval.
		let approved = auditor.approved;
		let output = auditor.output;
		if (hooks && !auditor.error) {
			const outcome = await hooks.runDecisionHooks(settings.module, "onAuditResult", {verdict: approved ? "approved" : "disapproved", report: output, model: auditor.model}, await hookContext());
			if (!current()) return cancelled();
			if (outcome.block && approved) { approved = false; output = `${output}\n\nRejected by your module: ${outcome.block}`; }
			if (outcome.notes.length) output = `${output}\n\nNotes from your module:\n${outcome.notes.map(note => `- ${note}`).join("\n")}`;
		}
		const report = auditorReportText(output);
		const verdict = approved ? "approved" : auditor.error ? "error" : "disapproved";
		if (!settle({type: "audit_result", auditId, goalId: target.id, verdict, report: output || auditor.error || "Auditor produced no output.", at: nowIso()})) return persistenceError();
		core.view.setAuditResult(verdict, output || auditor.error || "Auditor produced no output.");
		if (!approved) {
			const text = ["Goal audit rejected.", "", "Goal completion rejected by independent auditor.", auditor.model ? `Auditor model: ${auditor.model}${auditor.thinkingLevel ? `:${auditor.thinkingLevel}` : ""}` : undefined, auditor.error ? `Auditor error: ${auditor.error}` : undefined, "", report || "Auditor produced no approval marker."].filter(line => line !== undefined).join("\n");
			message("rejected", text, auditor.model);
			return {content: [{type: "text", text}], details: goalDetails(core.state.goal)};
		}
		message("approved", ["Auditor: I approve this completion claim.", auditor.model ? `Auditor model: ${auditor.model}${auditor.thinkingLevel ? `:${auditor.thinkingLevel}` : ""}` : undefined, "", report || "Auditor approved completion."].filter(line => line !== undefined).join("\n"), auditor.model);
		return commitCompletion(core, ctx, {goal: target, focus, auditorReport: report});
	} catch (error) {
		if (isStaleExtensionContextError(error)) return cancelled();
		throw error;
	} finally {
		signal?.removeEventListener("abort", stopAudit);
		// Covers a dialog/host exception as well as late cancellation; settlement is claimed once.
		if (run.phase !== "settled") run.cancel("Completion audit ended without a terminal result.");
	}
}
