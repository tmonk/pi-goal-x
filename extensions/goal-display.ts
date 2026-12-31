import { t } from "./i18n/index.ts";
import { truncateText } from "./goal-startup.ts";
import type { GoalSummary } from "./goal-record.ts";

interface GoalUsageLike {
	tokensUsed: number;
	activeSeconds: number;
}

export interface GoalDisplayRecordLike {
	objective: string;
	status: "active" | "paused" | "blocked" | "budget_limited" | "complete";
	autoContinue: boolean;
	usage: GoalUsageLike;
	sisyphus: boolean;
	stopReason?: "user" | "agent";
}



export { truncateText };

export const withoutHeading = (s: string) => s.replace(/^=+.*=+\n+/, "");

export function displayObjectiveTitle(objective: string): string {
	const lines = objective.replace(/\r/g, "").split("\n").map((line) => line.trim()).filter(Boolean);
	const sectionHeader = /^(success criteria|boundaries|constraints|steps|order rules|don'ts|if blocked|if blocked \/ unclear \/ failing|sisyphus reminder)\s*[:：]/i;
	for (const line of lines) {
		if (/^=+\s*(?:sisyphus\s+)?goal\s*=+$/i.test(line)) continue;
		const objectiveMatch = line.match(/^(?:objective|目标)\s*[:：]\s*(.+)$/i);
		if (objectiveMatch?.[1]) return objectiveMatch[1].trim();
		if (sectionHeader.test(line)) continue;
		return line;
	}
	return truncateText(objective);
}

export function formatTokenValue(value: number): string {
	const safe = Math.max(0, Math.floor(value));
	const compact =
		safe >= 1_000_000_000
			? `${(safe / 1_000_000_000).toFixed(safe >= 10_000_000_000 ? 0 : 1).replace(/\.0$/, "")}B`
			: safe >= 1_000_000
				? `${(safe / 1_000_000).toFixed(safe >= 10_000_000 ? 0 : 1).replace(/\.0$/, "")}M`
				: safe >= 10_000
					? `${(safe / 1_000).toFixed(0)}K`
					: safe >= 1_000
						? `${(safe / 1_000).toFixed(1).replace(/\.0$/, "")}K`
						: String(safe);
	const exact = safe.toLocaleString("en-US");
	if (compact === exact) return `${exact} tokens`;
	return `${compact} (${exact}) tokens`;
}

export function formatDuration(seconds: number): string {
	const total = Math.max(0, Math.floor(seconds));
	const hours = Math.floor(total / 3600);
	const minutes = Math.floor((total % 3600) / 60);
	const secs = total % 60;
	if (hours > 0) return `${hours}h${minutes.toString().padStart(2, "0")}m${secs.toString().padStart(2, "0")}s`;
	if (minutes > 0) return `${minutes}m${secs.toString().padStart(2, "0")}s`;
	return `${secs}s`;
}

export function statusLabel(goal: Pick<GoalDisplayRecordLike, "sisyphus" | "status" | "autoContinue" | "stopReason">): string {
	const prefix = goal.sisyphus ? "sisyphus " : "";
	if (goal.status === "active" && goal.autoContinue) return `${prefix}running`;
	if (goal.status === "paused" && goal.stopReason === "agent") return `${prefix}paused (agent)`;
	if (goal.status === "blocked") return `${prefix}blocked`;
	if (goal.status === "budget_limited") return `${prefix}budget limited`;
	return `${prefix}${goal.status}`;
}

/** Like statusLabel, for the host UI only. statusLabel stays English because the model and goal files read it. */
export function displayStatusLabel(goal: Pick<GoalDisplayRecordLike, "sisyphus" | "status" | "autoContinue" | "stopReason">): string {
	const sisyphus = goal.sisyphus;
	if (goal.status === "active" && goal.autoContinue) return sisyphus ? t("sisyphus running") : t("running");
	if (goal.status === "paused" && goal.stopReason === "agent") return sisyphus ? t("sisyphus paused (agent)") : t("paused (agent)");
	if (goal.status === "blocked") return sisyphus ? t("sisyphus blocked") : t("blocked");
	if (goal.status === "budget_limited") return sisyphus ? t("sisyphus budget limited") : t("budget limited");
	const plain = goal.status === "active" ? t("active") : goal.status === "paused" ? t("paused") : t("complete");
	return sisyphus ? t("sisyphus {status}", { status: plain }) : plain;
}

export function footerStatus(goal: GoalDisplayRecordLike): string {
	const usageBits: string[] = [];
	if (goal.usage.activeSeconds > 0) usageBits.push(formatDuration(goal.usage.activeSeconds));
	if (goal.usage.tokensUsed > 0) usageBits.push(formatTokenValue(goal.usage.tokensUsed).split(" ")[0]!);
	const usage = usageBits.length > 0 ? ` [${usageBits.join(" ")}]` : "";
	const prefix = goal.sisyphus ? "goal✊" : "goal";
	return `${prefix}: ${displayStatusLabel(goal)}${usage} - ${truncateText(withoutHeading(goal.objective), 60)}`;
}

export function oneLineSummary(goal: GoalSummary | null): string {
	if (!goal) return t("No goal is set.");
	const tail = goal.usage.tokensUsed > 0 ? ` [${formatTokenValue(goal.usage.tokensUsed).split(" ")[0]}]` : "";
	return `${displayStatusLabel(goal)}${tail} - ${truncateText(withoutHeading(goal.objective))}`;
}
