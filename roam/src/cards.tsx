// The goal tools' steps in a chat, and what came of asking to complete a goal, shown in place.
import { Notice, Stack } from "@earendil-works/elanor-react";
import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { type ToolCall, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { messages } from "./messages.ts";
import { Prose } from "./prose.tsx";

const STEPS = [
	["create_goal", "created", "creating"],
	["get_goal", "read", "reading"],
	["set_goal_tasks", "listed", "listing"],
	["update_goal_task", "ticked", "ticking"],
	["goal_questionnaire", "asked", "asking"],
	["propose_goal_draft", "proposed", "proposing"],
] as const;

/** The first line of a completion's outcome, as the goal core words it. */
const OUTCOME = /^(Goal audit (approved|skipped|rejected)\.|Goal completion (rejected|failed)\b.*|Goal complete\.)/;

/** The verdict and what the auditor or the verify command said: the rest of an outcome is the goal, shown elsewhere. */
export function outcome(output: string): { title: string; body: string; failed: boolean } | undefined {
	const title = OUTCOME.exec(output)?.[0];
	if (!title) return undefined;
	const rest = output.slice(title.length).trim();
	const approval = /^Auditor approval:\n([\s\S]*?)\n\nGoal complete\./.exec(rest);
	const failed = /rejected|failed/.test(title);
	return { title, body: failed ? rest : (approval?.[1] ?? ""), failed };
}

function Outcome({ call }: { call: ToolCall }) {
	const shown = outcome(call.output);
	if (!shown) return null;
	return (
		<Stack gap="small">
			<Notice.Root live={false} semantic={shown.failed ? "warning" : "information"}>
				<Notice.Icon />
				<Notice.Title>{shown.title}</Notice.Title>
			</Notice.Root>
			{shown.body && (
				<div style={{ maxHeight: 320, overflow: "auto" }}>
					<Prose text={shown.body} />
				</div>
			)}
		</Stack>
	);
}

export function goalCards(self: FacetSelf): void {
	for (const [tool, done, doing] of STEPS) {
		toolCard(self, tool, {
			describe: () => ({ kind: "tool", verb: messages.message(`step-${done}`) }),
			summary: (count, place) => ({ message: messages.message(`${place}-${done}`), count }),
			running: () => ({ kind: "tool", verb: messages.message(`step-${doing}`) }),
		});
	}
	const status = (args: Record<string, unknown>) => (args.status === "complete" || args.status === "blocked" ? args.status : "paused");
	toolCard(self, "update_goal", {
		describe: ({ args }) => ({ kind: "tool", verb: messages.message(`step-${status(args)}`) }),
		running: ({ args }) => ({ kind: "tool", verb: messages.message(status(args) === "complete" ? "step-checking" : `step-${status(args)}`) }),
		summary: (count, place) => ({ message: messages.message(`${place}-updated`), count }),
		hasResult: (call) => outcome(call.output) !== undefined,
		result: Outcome,
	});
}
