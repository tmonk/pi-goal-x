// The goal tools a session's agent gets. Names, schemas, rules and report text are the Pi extension's; this file
// only loads and saves the goal Pi Roam's way. Pi Roam has no /goal commands, so goal_control stands in for them.
import { defineTool, type ToolExecutionApi } from "@earendil-works/pi-roam/v1/worker";
import { Type } from "typebox";
import { goalDetailPage } from "../extensions/goal-detail.ts";
import { statusLabel } from "../extensions/goal-display.ts";
import { extractVerificationContract } from "../extensions/goal-contract.ts";
import {
	buildCompletionReport,
	buildGoalCreatedReport,
	buildTaskSummary,
	auditorReportText,
	taskCompletionBlockWarning,
	validateGoalAgentPause,
	validateGoalBlock,
	validateGoalCompletion,
} from "../extensions/goal-policy.ts";
import { createGoal, nowIso, validateTokenBudgetInput, type GoalRecord } from "../extensions/goal-record.ts";
import { compactGoalLines, detailedSummary } from "../extensions/goal-summary.ts";
import { deriveTasksFromObjective } from "../extensions/goal-task-derive.ts";
import { convertFlatTasks, countTasks, renderTaskLines, type FlatTaskInput } from "../extensions/goal-task-tree.ts";
import { applyTaskBatch } from "../extensions/goal-task-update.ts";
import { normalizeTaskProgress, planUpdateGoal } from "../extensions/goal-tool-inputs.ts";
import {
	CREATE_GOAL_TOOL_SPEC,
	GET_GOAL_TOOL_SPEC,
	SET_GOAL_TASKS_TOOL_SPEC,
	UPDATE_GOAL_TASK_TOOL_SPEC,
	UPDATE_GOAL_TOOL_SPEC,
} from "../extensions/goal-tool-specs.ts";
import { agentPausedGoal, blockedGoal, completedGoal, taskProgressSpec, withTaskList } from "../extensions/goal-transitions.ts";
import { audit, type AuditorExtensions } from "./auditor.ts";
import { goalText } from "./prompt.ts";
import { changeState, conversationTokens, readState, type GoalState, type Context } from "./state.ts";


const text = (value: string) => ({ output: [{ type: "text" as const, text: value }] });
const NO_GOAL = "No goal is set in this session. Call create_goal with the objective when the user explicitly asks to start a persistent goal.";

/** Offered to the model as a tool of its own, not only from code. Roam reads it; its tool type does not list it. */
const DIRECT = { direct: true } as const;

/** The goal with the tokens it has spent, which Pi Roam counts per conversation. */
async function currentGoal(api: ToolExecutionApi, context: Context): Promise<GoalState> {
	const state = await readState(api, api.conversationId, context);
	if (!state.goal) return state;
	const tokensUsed = Math.max(0, await conversationTokens(api, api.conversationId, context) - state.tokenBaseline);
	const activeSeconds = Math.max(0, Math.round((Date.now() - Date.parse(state.goal.createdAt)) / 1000));
	return { ...state, goal: { ...state.goal, usage: { tokensUsed, activeSeconds } } };
}

/** Apply `change` to the goal, after `check` accepts the goal as it is inside the transaction. */
function update(api: ToolExecutionApi, context: Context, check: (goal: GoalRecord) => string | undefined, change: (goal: GoalRecord) => Parameters<typeof changeState>[2] extends (state: GoalState) => infer R ? R : never) {
	return changeState(api, context, (state) => {
		if (!state.goal) return NO_GOAL;
		return check(state.goal) ?? change(state.goal);
	});
}

const refusal = (gate: { ok: true } | { ok: false; message: string }) => (gate.ok ? undefined : gate.message);

const getGoal = defineTool({
	...pick(GET_GOAL_TOOL_SPEC),
	replay: "safe",
	async execute(params, api, context) {
		const { goal, events } = await currentGoal(api, context);
		if (!goal) return text(NO_GOAL);
		const { section, task_id, cursor, include_history } = params as { section?: string; task_id?: string; cursor?: string; include_history?: boolean };
		if (section === "objective" || section === "tasks" || section === "history") {
			return text(goalDetailPage(goal, { section, task_id: task_id?.trim() || undefined, cursor }, events).text);
		}
		const lines = compactGoalLines([`Goal ${goal.id}: ${statusLabel(goal)}, ${goal.sisyphus ? "sisyphus" : "regular"}`], goal);
		if (include_history) lines.push(...events.slice(-8).map((event) => `- ${event.at} ${event.type}`));
		return text(lines.join("\n"));
	},
});

const createGoalTool = defineTool({
	...pick(CREATE_GOAL_TOOL_SPEC, "Create a persistent goal for this session, only on explicit user request. A session holds one goal at a time."),
	async execute(params, api, context) {
		const { objective: raw, mode, token_budget } = params as { objective: string; mode?: string; token_budget?: number };
		const objective = raw.trim();
		if (!objective) return text("create_goal requires a non-empty objective.");
		let tokenBudget: number | undefined;
		if (token_budget !== undefined) {
			const gate = validateTokenBudgetInput(token_budget);
			if (!gate.ok) return text(gate.message);
			tokenBudget = gate.value;
		}
		const cleaned = extractVerificationContract(objective);
		const goal: GoalRecord = {
			...createGoal({ objective: cleaned.objective, autoContinue: true, sisyphus: mode === "sisyphus" }),
			verificationContract: cleaned.verificationContract,
			tokenBudget,
		};
		const tokenBaseline = await conversationTokens(api, api.conversationId, context);
		const changed = await changeState(api, context, (state) => {
			if (state.goal && state.goal.status !== "complete") {
				return `This session already has a ${statusLabel(state.goal)} goal. Ask the user before replacing it: goal_control({action: "clear"}), then create_goal.`;
			}
			return {
				goal, tokenBaseline, runningSince: Date.now(), events: [],
				event: { type: "goal_created", goalId: goal.id, objective: goal.objective, sisyphus: goal.sisyphus, autoContinue: true, at: goal.createdAt },
			};
		});
		if (typeof changed === "string") return text(changed);
		const steps = deriveTasksFromObjective(goal.objective);
		const bootstrap = steps?.length
			? `\n\nThe objective contains ${steps.length} ordered step${steps.length === 1 ? "" : "s"}; propose them as the task tree with set_goal_tasks if the user wants tracked milestones.`
			: "";
		const report = buildGoalCreatedReport({ objective: goal.objective, detailedSummary: detailedSummary(goal), tokenBudget });
		return text(`${report}${bootstrap}\n\n${goalText(goal)}`);
	},
});

function updateGoalTool(extensions: AuditorExtensions) {
	return defineTool({
		...pick(UPDATE_GOAL_TOOL_SPEC, "Complete, block or pause the goal. Completion is checked by an independent auditor, which takes a while."),
		// Completion waits for the auditor's conversation; a rerun after a restart finds it again.
		replay: "safe",
		async execute(params, api, context) {
			const planned = planUpdateGoal(params);
			if (!planned.ok) return { ...text(planned.message), isError: true };
			const { plan } = planned;
			if (plan.action === "continuation") {
				return text(plan.continuation.kind === "ready"
					? "Noted. The goal continues."
					: "Waiting is not available in Pi Roam. Keep working, or pause the goal with a reason.");
			}
			if (plan.action === "blocked") {
				const reason = plan.reason.trim();
				const done = await update(api, context, (goal) => refusal(validateGoalBlock({ goal })), (goal) => ({
					goal: blockedGoal(goal, reason),
					event: { type: "goal_blocked", goalId: goal.id, reason, source: "agent", at: nowIso() },
				}));
				return text(typeof done === "string" ? done : "Goal blocked. Continuation stopped; the goal is waiting for the user to resume or clear it. Stop now.");
			}
			if (plan.action === "paused") {
				const reason = plan.reason.trim();
				const action = plan.suggestedAction?.trim() || undefined;
				const done = await update(api, context, (goal) => refusal(validateGoalAgentPause({ goal })), (goal) => ({
					goal: agentPausedGoal(goal, reason, action),
					event: { type: "goal_paused", goalId: goal.id, reason, suggestedAction: action, source: "agent", at: nowIso() },
				}));
				return text(typeof done === "string" ? done : `Goal paused by the agent: ${reason}.${action ? ` Suggested next step: ${action}` : ""} Stop now; the user can ask to resume it.`);
			}
			const state = await currentGoal(api, context);
			const gate = validateGoalCompletion({ goal: state.goal });
			if (!gate.ok) return text(gate.message);
			const goal = state.goal!;
			const unfinished = goal.taskList ? taskCompletionBlockWarning(goal.taskList) : null;
			if (unfinished) return text(unfinished);
			const result = await audit(api, context, extensions, goal, state.events, plan.completionSummary);
			const report = auditorReportText(result.output);
			const at = nowIso();
			const verdict = result.approved ? "approved" as const : result.error ? "error" as const : "disapproved" as const;
			const auditResult = { type: "audit_result" as const, auditId: String(api.taskId), goalId: goal.id, verdict, report: result.output || result.error || "Auditor produced no output.", at };
			const done = await update(api, context,
				(current) => (current.id === goal.id && current.status === goal.status ? undefined : "The goal changed during the audit; not marking it complete."),
				(current) => result.approved
					? { goal: completedGoal(current), event: [auditResult, { type: "goal_completed", goalId: goal.id, at }] }
					: { event: auditResult });
			if (typeof done === "string") return text(done);
			if (!result.approved) {
				return text(["Goal audit rejected.", "", "Goal completion rejected by independent auditor.", result.error ? `Auditor error: ${result.error}` : "", "", report || "Auditor produced no approval marker."].join("\n"));
			}
			const completed = { ...done.goal!, usage: goal.usage };
			return text(buildCompletionReport({ detailedSummary: detailedSummary(completed), auditorReport: report, taskSummary: completed.taskList ? buildTaskSummary(completed.taskList) : null }));
		},
	});
}

const setGoalTasks = defineTool({
	...pick(SET_GOAL_TASKS_TOOL_SPEC, "Set or restructure the task tree. Matching IDs retain progress; removed IDs are deleted."),
	async execute(params, api, context) {
		const { tasks, block_completion } = params as { tasks: FlatTaskInput[]; block_completion?: boolean };
		const converted = convertFlatTasks(tasks, {});
		if (!converted.ok) return text(converted.message);
		const blockCompletion = block_completion === true;
		const done = await update(api, context,
			(goal) => (goal.status === "active" || goal.status === "paused" ? undefined : `set_goal_tasks applies to an active or paused goal; this goal is ${statusLabel(goal)}.`),
			(goal) => {
				const next = withTaskList(goal, converted.tasks, blockCompletion, nowIso());
				return { goal: next, event: { type: "task_list_set", goalId: goal.id, taskCount: countTasks(next.taskList?.tasks), blockCompletion, at: next.updatedAt } };
			});
		if (typeof done === "string") return text(done);
		return text([`Task list set (${countTasks(done.goal?.taskList?.tasks)}):`, ...renderTaskLines(done.goal?.taskList?.tasks ?? [])].join("\n"));
	},
});

const updateGoalTask = defineTool({
	...pick(UPDATE_GOAL_TASK_TOOL_SPEC),
	async execute(params, api, context) {
		const normalized = normalizeTaskProgress(params);
		if (!normalized.ok) return text(normalized.message);
		const specs = normalized.updates.map((input) => taskProgressSpec(input));
		let failed: string | undefined;
		const done = await update(api, context,
			(goal) => {
				if (goal.status !== "active") return `update_goal_task applies only to an active goal (current status: ${goal.status}).`;
				return goal.taskList ? undefined : "The goal has no task list.";
			},
			(goal) => {
				const next = structuredClone(goal);
				const applied = applyTaskBatch(next, specs, () => true);
				if (!applied.ok) {
					failed = applied.message;
					return {};
				}
				return { goal: next, event: applied.events };
			});
		if (typeof done === "string") return text(done);
		if (failed) return text(failed);
		return text(`${normalized.updates.map((u) => `${u.task_id} ${u.status}`).join("; ")}. ${buildTaskSummary(done.goal!.taskList!)}.`);
	},
});

const goalControl = defineTool({
	name: "goal_control",
	description: "Pause, resume or clear this session's goal. Only when the user asks for it.",
	...DIRECT,
	parameters: Type.Object({ action: Type.Unsafe<"pause" | "resume" | "clear">({ type: "string", enum: ["pause", "resume", "clear"] }) }, { additionalProperties: false }),
	async execute(params, api, context) {
		const { action } = params as { action: "pause" | "resume" | "clear" };
		const tokens = await conversationTokens(api, api.conversationId, context);
		const at = nowIso();
		const done = await update(api, context,
			(goal) => {
				if (action === "pause" && goal.status !== "active") return `Only an active goal can be paused; this one is ${statusLabel(goal)}.`;
				if (action === "resume" && goal.status === "complete") return "The goal is already complete.";
				return undefined;
			},
			(goal) => {
				if (action === "clear") return { goal: null, event: { type: "goal_aborted", goalId: goal.id, reason: "cleared", at } };
				if (action === "pause") return { goal: { ...goal, status: "paused", autoContinue: false, stopReason: "user", updatedAt: at }, event: { type: "goal_paused", goalId: goal.id, reason: "user", source: "user", at } };
				const resumed: GoalRecord = { ...goal, status: "active", autoContinue: true, stopReason: undefined, pauseReason: undefined, pauseSuggestedAction: undefined, updatedAt: at };
				return { goal: resumed, runningSince: Date.now(), event: { type: "goal_resumed", goalId: goal.id, reason: "user", at } };
			});
		if (typeof done === "string") return text(done);
		if (action === "clear") return text("Goal cleared.");
		if (action === "pause") return text("Goal paused. It stays paused until the user asks to resume it.");
		const used = done.goal!.tokenBudget !== undefined && tokens - done.tokenBaseline >= done.goal!.tokenBudget;
		return text(`${used ? "Goal resumed, but its token budget is spent, so it will not continue on its own." : "Goal resumed."}\n\n${goalText(done.goal!)}`);
	},
});

/** A shared spec as a Pi Roam tool, offered to the model directly. Its guidelines join the description. */
function pick(spec: { name: string; description: string; promptGuidelines?: string[]; parameters: ReturnType<typeof Type.Object> }, description = spec.description) {
	return {
		name: spec.name,
		description: [description, ...(spec.promptGuidelines ?? [])].join(" "),
		parameters: spec.parameters,
		...DIRECT,
	};
}

export function goalTools(extensions: AuditorExtensions) {
	return [getGoal, createGoalTool, updateGoalTool(extensions), setGoalTasks, updateGoalTask, goalControl];
}
