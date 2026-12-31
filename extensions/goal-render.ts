/** How pi draws goal tool results and goal messages. */
import { t } from "./i18n/index.ts";
import { getMarkdownTheme, type Theme } from "@earendil-works/pi-coding-agent";
import { Container, Markdown, Text, type Component } from "@earendil-works/pi-tui";
import { oneLineSummary } from "./goal-display.ts";
import type { GoalAuditEventDetails } from "./goal-format.ts";
import { asRecord, type GoalEventDetails, type GoalEventKind, type GoalMode, type GoalStateEntry, type GoalStatus } from "./goal-record.ts";

export function renderGoalResult(result: { details?: unknown; content: Array<{ type: string; text?: string }> }, options: { expanded?: boolean } | undefined, theme: Theme): Text {
	const first = result.content.find((item) => item.type === "text" && typeof item.text === "string");
	const firstText = first?.text ?? "";
	const details = result.details as GoalStateEntry | undefined;
	if (details && typeof details === "object" && "resultDetail" in details && details.resultDetail && options?.expanded) {
		// E7: the collapsed heading stays byte-identical; the full reason is one
		// keystroke away in the expanded tool-result detail view.
		return new Text(`${firstText}\n${details.resultDetail}`, 0, 0);
	}
	if (!details || typeof details !== "object" || !("goal" in details) || !details.goal) {
		return new Text(firstText, 0, 0);
	}
	if (
		firstText.startsWith("Goal audit ")
		|| firstText.startsWith("Goal completion rejected")
		|| firstText.startsWith("Goal complete.")
		|| firstText.startsWith("Goal paused.")
		|| firstText.startsWith("Goal aborted.")
		|| firstText.startsWith("Goal confirmed and created.")
	) {
		return new Text(firstText, 0, 0);
	}
	return new Text(theme.fg("accent", `${t("Goal")} `) + theme.fg("muted", oneLineSummary(details.goal)), 0, 0);
}

const GOAL_STATUSES = ["active", "paused", "blocked", "budget_limited", "complete"] as const;

function normalizeGoalEventDetails(value: unknown): GoalEventDetails {
	const raw = asRecord(value);
	// "checkpoint" is the only kind writers emit today; "stale" remains a
	// legacy read for historical checkpoint entries.
	const kind: GoalEventKind = raw?.kind === "stale" ? "stale" : "checkpoint";
	const goalId = typeof raw?.goalId === "string" ? raw.goalId : "unknown";
	const focus: GoalMode | undefined = raw?.focus === "sisyphus" ? "sisyphus" : raw?.focus === "goal" ? "goal" : undefined;
	const known = (value: unknown): value is GoalStatus => typeof value === "string" && (GOAL_STATUSES as readonly string[]).includes(value);
	const status = known(raw?.status) ? raw.status : undefined;
	const currentStatus =
		known(raw?.currentStatus)
			? raw.currentStatus
			: raw?.currentStatus === null
				? null
				: undefined;
	return {
		kind,
		goalId,
		status,
		objective: typeof raw?.objective === "string" ? raw.objective : undefined,
		timestamp: typeof raw?.timestamp === "number" ? raw.timestamp : undefined,
		currentGoalId: typeof raw?.currentGoalId === "string" || raw?.currentGoalId === null ? raw.currentGoalId : undefined,
		currentStatus,
		focus,
	};
}

function eventStatusLabel(status: GoalStatus): string {
	return status === "active" ? t("active") : status === "paused" ? t("paused") : status === "blocked" ? t("blocked") : status === "budget_limited" ? t("budget limited") : t("complete");
}

export function renderGoalEvent(message: { details?: GoalEventDetails }, options: { expanded: boolean }, theme: Theme): Text {
	const details = normalizeGoalEventDetails(message.details);
	const label = details.kind === "stale" ? t("stale checkpoint") : t("checkpoint");
	if (!options.expanded) {
		return new Text(theme.fg("customMessageLabel", `${t("Goal")} `) + theme.fg("customMessageText", label), 0, 0);
	}
	const lines = [t("Status: {status}", { status: details.status === "active" ? t("running") : details.status ? eventStatusLabel(details.status) : t("unknown") })];
	if (details.objective) lines.push(t("Objective: {objective}", { objective: details.objective }));
	lines.push(t("Goal id: {id}", { id: details.goalId }));
	if (details.currentGoalId || details.currentStatus) {
		const current = details.currentGoalId ?? t("none");
		lines.push(details.currentStatus
			? t("Current: {goal} ({status})", { goal: current, status: eventStatusLabel(details.currentStatus) })
			: t("Current: {goal}", { goal: current }));
	}
	return new Text(
		theme.fg("customMessageLabel", `${t("Goal")} ${label}`) + "\n" + theme.fg("customMessageText", lines.join("\n")),
		0,
		0,
	);
}

/** An audit result is the auditor's own Markdown report, so it is drawn as Markdown. */
export function renderGoalAuditEvent(message: { content?: unknown; details?: GoalAuditEventDetails }, _options: { expanded: boolean }, theme: Theme): Component {
	const phase = message.details?.phase ?? "started";
	const label = phase === "approved" ? t("Goal audit approved") : phase === "rejected" ? t("Goal audit rejected") : phase === "skipped" ? t("Goal audit skipped") : t("Goal audit started");
	const content = typeof message.content === "string" ? message.content : t("{heading}.", { heading: label });
	const heading = theme.fg("customMessageLabel", label);
	if (phase !== "approved" && phase !== "rejected") return new Text(heading + "\n" + theme.fg("customMessageText", content), 0, 0);
	const body = new Container();
	body.addChild(new Text(heading, 0, 0));
	body.addChild(new Markdown(content, 0, 0, getMarkdownTheme(), { color: text => theme.fg("customMessageText", text) }));
	return body;
}
