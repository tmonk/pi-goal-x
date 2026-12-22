// The goal in ⌘K: open it, pause or resume it, and draft one from what is typed there.
import type { FacetSelf, SessionId } from "@earendil-works/pi-roam/v1";
import { type Command, command, TaskAltIcon, useAction, useCommand, useHeld } from "@earendil-works/pi-roam/v1/web";
import { CommandGroup, CommandItem, useCommandMenuQuery } from "@earendil-works/pi-roam/v1/web/commands";
import { useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { GoalRemote } from "./contract.ts";
import { GoalSide } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { goalPlugin } from "./plugin.ts";

const named = (name: "open" | "pause" | "resume" | "draft" | "start"): Command => ({ id: goalPlugin.id(name), title: messages.message(`${name}Command`), icon: TaskAltIcon });
const COMMANDS = { open: named("open"), pause: named("pause"), resume: named("resume"), draft: named("draft"), start: named("start") };

export function goalCommands(self: FacetSelf): void {
	for (const each of Object.values(COMMANDS)) command(self, each);
}

/** Handles the commands for the session on screen. `state` is its focused goal's, when it has one. */
export function useGoalCommands(session: SessionId, state: string | undefined) {
	const side = useSessionSide();
	const hold = useHeld(GoalRemote, { session }, ["snapshot"] as const);
	const held = hold.kind === "ready" ? hold.held : undefined;
	const action = useAction(held);
	const send = held?.can.send;
	const press = (name: string, params?: Record<string, unknown>) => void action.run(async (ctx) => void (await send!.action({ name, params }, ctx)));
	const stopped = state === "paused" || state === "blocked" || state === "budget_limited";
	useCommand(COMMANDS.open, side ? () => side.open(GoalSide) : undefined);
	useCommand(COMMANDS.pause, send && state && !stopped && state !== "complete" ? () => press("pause") : undefined);
	useCommand(COMMANDS.resume, send && stopped && state !== "budget_limited" ? () => press("resume") : undefined);
	// The agent's questions and the new goal show in the chat.
	const typed = (id: "goal" | "goal-direct", title: "draftCommand" | "startCommand") => (send ? () => ({ page: <Typed title={title} run={(args) => press("command", { id, args })} /> }) : undefined);
	useCommand(COMMANDS.draft, typed("goal", "draftCommand"));
	useCommand(COMMANDS.start, typed("goal-direct", "startCommand"));
}

/** A menu page that takes what is typed as the goal. */
function Typed({ title, run }: { title: "draftCommand" | "startCommand"; run: (args: string) => void }) {
	const query = useCommandMenuQuery().trim();
	return query ? (
		<CommandGroup title={messages.message(title)}>
			<CommandItem onPick={() => run(query)} title={query} />
		</CommandGroup>
	) : (
		<CommandGroup title={messages.message("typeGoal")}>{null}</CommandGroup>
	);
}
