// The goal commands in the composer: listed as you type `/`, and run or sent on one Enter once a whole one is typed.
// Roam's composer adds a line on Enter while its completion list is open, also when the list only says "Nothing found",
// and a pick from the list inserts the command for a second Enter (`onPromptKey` in its transcript/composer.tsx).
import { Composer, Text } from "@earendil-works/elanor-react";
import type { SessionId } from "@earendil-works/pi-roam/v1";
import { ErrorLine, useAction, useHeld, useMessages } from "@earendil-works/pi-roam/v1/web";
import { type ComposerButtonProps, type TextSourceProps, useSessionSide } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef, useState } from "react";
import { type ActionAnswer, GoalRemote } from "./contract.ts";
import { GoalSide } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { COMMANDS } from "./names.ts";
import { plain } from "./plain.ts";

export function CommandSource({ query, report }: TextSourceProps) {
	const { t } = useMessages(messages);
	useEffect(() => {
		const wanted = query.toLowerCase();
		const items = COMMANDS.flatMap((name, at) => {
			const score = !wanted ? 1 : name === wanted ? 100 : name.startsWith(wanted) ? 80 : name.includes(wanted) ? 50 : 0;
			// Roam sorts equal scores by name: the list keeps its own order.
			return score ? [{ key: name, label: name, hint: t(`about-${name}`), score: score - at / 100, insert: `/${name} ` }] : [];
		});
		report({ query, items, done: true });
	}, [query, report, t]);
	return null;
}

/** Commands that only control the goal or show it: the composer runs them itself, so the model is not asked. */
const CONTROLS = new Set(["goal-pause", "goal-resume", "goal-unfocus", "goal-cancel", "goal-clear"]);
const VIEWS = new Set(["goal-status", "goal-list", "goal-focus", "goal-settings"]);

export function SendGoalCommand({ where }: ComposerButtonProps) {
	return where.session === undefined ? <WholeCommandSender /> : <SessionCommands session={where.session} />;
}

/** In a session, a control command acts at once, also while the agent works. */
function SessionCommands({ session }: { session: SessionId }) {
	const side = useSessionSide();
	const hold = useHeld(GoalRemote, { session }, ["snapshot"] as const);
	const send = hold.kind === "ready" ? hold.held.can.send : undefined;
	const action = useAction(hold.kind === "ready" ? hold.held : undefined);
	const [said, setSaid] = useState("");
	useEffect(() => {
		const timer = said ? setTimeout(() => setSaid(""), 8000) : undefined;
		return () => clearTimeout(timer);
	}, [said]);
	const run = (text: string) => {
		const id = text.slice(1);
		if (VIEWS.has(id) && side) side.open(GoalSide);
		else if (CONTROLS.has(id) && send)
			void action.run(async (ctx) => {
				const answer = (await send.action({ name: "command", params: { id, args: "" } }, ctx)) as ActionAnswer;
				setSaid(plain([answer.error, ...answer.notices].filter(Boolean).join("\n")));
			});
		else return false;
		return true;
	};
	return (
		<>
			<WholeCommandSender onInput={() => setSaid("")} run={run} />
			{said && <Text style={{ whiteSpace: "pre-wrap" }}>{said}</Text>}
			<ErrorLine text={action.error} />
		</>
	);
}

/** Takes a whole typed command on Enter and on Send: `run` acts on it itself, or it is sent as a message. */
function WholeCommandSender({ run, onInput }: { run?: (command: string) => boolean; onInput?: () => void }) {
	const actions = Composer.useActions();
	const marker = useRef<HTMLSpanElement>(null);
	const latest = useRef({ run, onInput });
	latest.current = { run, onInput };
	useEffect(() => {
		// The nearest ancestor that holds the message field: this composer's own.
		let composer = marker.current?.parentElement;
		while (composer && !composer.querySelector("[data-message]")) composer = composer.parentElement;
		const field = () => composer?.querySelector<HTMLElement>("[data-message]");
		// On a touch screen Enter adds a line and the Send button sends, as everywhere in Roam's composer.
		const touch = matchMedia("(pointer: coarse)").matches;
		// Set once the person has moved through the list: Enter then picks what they moved to.
		let moved = false;
		const typed = () => {
			const text = field()?.innerText.trim() ?? "";
			return COMMANDS.some((name) => text === `/${name}`) ? text : undefined;
		};
		const take = (event: Event, command: string, sendIt: boolean) => {
			const ran = latest.current.run?.(command);
			if (!ran && !sendIt) return;
			event.preventDefault();
			event.stopPropagation();
			if (!ran) return actions.submit();
			// Emptied as the person would, so the kept draft goes too.
			const input = field()!;
			input.focus();
			getSelection()?.selectAllChildren(input);
			document.execCommand("delete");
		};
		const changed = () => {
			moved = false;
			if (typed() !== undefined || field()?.innerText.trim()) latest.current.onInput?.();
		};
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "ArrowUp" || event.key === "ArrowDown") moved = true;
			const plain = event.key === "Enter" && !(event.shiftKey || event.altKey || event.isComposing || event.keyCode === 229);
			const inField = (event.target as Element).closest?.("[data-message]") as HTMLElement | null;
			if (!plain || touch || moved || !inField) return;
			const command = typed();
			// Without the list open Roam's own Enter sends; with it open, this does.
			if (command) take(event, command, inField.hasAttribute("data-popup-open"));
		};
		const onClick = (event: MouseEvent) => {
			const command = (event.target as Element).closest?.("[data-composer-send]") && typed();
			if (command) take(event, command, false);
		};
		composer?.addEventListener("keydown", onKey, true);
		composer?.addEventListener("click", onClick, true);
		composer?.addEventListener("input", changed, true);
		return () => {
			composer?.removeEventListener("keydown", onKey, true);
			composer?.removeEventListener("click", onClick, true);
			composer?.removeEventListener("input", changed, true);
		};
	}, [actions]);
	return <span hidden ref={marker} />;
}
