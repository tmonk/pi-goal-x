// The goal commands in the composer: listed as you type `/`, and sent on one Enter once a whole one is typed.
// Roam's composer adds a line on Enter while its completion list is open, also when the list only says "Nothing found",
// and a pick from the list inserts the command for a second Enter (`onPromptKey` in its transcript/composer.tsx).
import { Composer } from "@earendil-works/elanor-react";
import { useMessages } from "@earendil-works/pi-roam/v1/web";
import type { TextSourceProps } from "@earendil-works/pi-roam/v1/web/transcript";
import { useEffect, useRef } from "react";
import { messages } from "./messages.ts";
import { COMMANDS } from "./names.ts";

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

export function SendGoalCommand() {
	const actions = Composer.useActions();
	const marker = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		// On a touch screen Enter adds a line and the Send button sends, as everywhere in Roam's composer.
		if (matchMedia("(pointer: coarse)").matches) return;
		// The nearest ancestor that holds the message field: this composer's own.
		let composer = marker.current?.parentElement;
		while (composer && !composer.querySelector("[data-message]")) composer = composer.parentElement;
		// Set once the person has moved through the list: Enter then picks what they moved to.
		let moved = false;
		const onInput = () => void (moved = false);
		const onKey = (event: KeyboardEvent) => {
			if (event.key === "ArrowUp" || event.key === "ArrowDown") moved = true;
			const field = (event.target as Element).closest?.("[data-message]") as HTMLElement | null;
			const plain = event.key === "Enter" && !(event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.isComposing || event.keyCode === 229);
			if (!plain || moved || !field?.hasAttribute("data-popup-open")) return;
			const typed = field.innerText.trim();
			if (!COMMANDS.some((name) => typed === `/${name}`)) return;
			event.preventDefault();
			event.stopPropagation();
			actions.submit();
		};
		composer?.addEventListener("keydown", onKey, true);
		composer?.addEventListener("input", onInput, true);
		return () => {
			composer?.removeEventListener("keydown", onKey, true);
			composer?.removeEventListener("input", onInput, true);
		};
	}, [actions]);
	return <span hidden ref={marker} />;
}
