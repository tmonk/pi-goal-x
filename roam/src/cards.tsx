// The goal tools' steps in a chat, and what came of asking to complete a goal, shown in place.
import { Chip, Notice, Stack } from "@earendil-works/elanor-react";
import type { FacetSelf } from "@earendil-works/pi-roam/v1";
import { TaskAltIcon } from "@earendil-works/pi-roam/v1/web";
import { type CardArgs, type EntryRendererProps, entryRenderer, type ToolCall, toolCard } from "@earendil-works/pi-roam/v1/web/transcript";
import { Note } from "./contract.ts";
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
		// No wider than the chat, so that a wide table in a report scrolls in place instead of being cut off.
		<Stack align="stretch" gap="small" style={{ alignSelf: "stretch", maxWidth: "100%", minWidth: 0 }}>
			<Notice.Root live={false} semantic={shown.failed ? "warning" : "information"}>
				<Notice.Icon />
				<Notice.Title>{shown.title}</Notice.Title>
			</Notice.Root>
			{shown.body && (
				<Prose text={shown.body} />
			)}
		</Stack>
	);
}

/** A line of the plugin's own: what a drafting message asks for, where a turn was stopped. */
function NoteLine({ entry }: EntryRendererProps<{ title: string }>) {
	return (
		<Chip.Root density="compact" variant="soft">
			<Chip.Icon>
				<TaskAltIcon />
			</Chip.Icon>
			<Chip.Label>{entry.data.title}</Chip.Label>
		</Chip.Root>
	);
}

export function goalCards(self: FacetSelf): void {
	entryRenderer(self, Note, NoteLine);
	for (const [tool, done, doing] of STEPS) {
		toolCard(self, tool, {
			describe: () => ({ kind: "tool", verb: messages.message(`step-${done}`) }),
			summary: (count, place) => ({ message: messages.message(`${place}-${done}`), count }),
			running: () => ({ kind: "tool", verb: messages.message(`step-${doing}`) }),
		});
	}
	// Arguments cut short (a script's long call) say nothing about the status.
	const status = (args: CardArgs) => {
		const given = args.kind === "object" ? args.value.status : undefined;
		return given === "complete" || given === "blocked" ? given : "paused";
	};
	toolCard(self, "update_goal", {
		describe: ({ args }) => ({ kind: "tool", verb: messages.message(`step-${status(args)}`) }),
		running: ({ args }) => ({ kind: "tool", verb: messages.message(status(args) === "complete" ? "step-checking" : `step-${status(args)}`) }),
		summary: (count, place) => ({ message: messages.message(`${place}-updated`), count }),
		hasResult: (call) => outcome(call.output) !== undefined,
		result: Outcome,
	});
}
