// Roam's composer adds a line on Enter while its completion list is open, also when the list only says "Nothing found"
// (`onPromptKey` in its transcript/composer.tsx), which is what a typed goal command shows. Enter sends it here instead.
import { Composer } from "@earendil-works/elanor-react";
import { useEffect, useRef } from "react";

const COMMAND = /^\/goal(-[a-z]+)*$/;

export function SendGoalCommand() {
	const actions = Composer.useActions();
	const marker = useRef<HTMLSpanElement>(null);
	useEffect(() => {
		// On a touch screen Enter adds a line and the Send button sends, as everywhere in Roam's composer.
		if (matchMedia("(pointer: coarse)").matches) return;
		// The nearest ancestor that holds the message field: this composer's own.
		let composer = marker.current?.parentElement;
		while (composer && !composer.querySelector("[data-message]")) composer = composer.parentElement;
		const onKey = (event: KeyboardEvent) => {
			const field = (event.target as Element).closest?.("[data-message]") as HTMLElement | null;
			const plain = event.key === "Enter" && !(event.shiftKey || event.ctrlKey || event.metaKey || event.altKey || event.isComposing);
			// Only the empty list: one with a highlighted entry takes Enter itself.
			if (!plain || !field?.hasAttribute("data-popup-open") || field.hasAttribute("aria-activedescendant")) return;
			if (!COMMAND.test(field.innerText.trim())) return;
			event.preventDefault();
			event.stopPropagation();
			actions.submit();
		};
		composer?.addEventListener("keydown", onKey, true);
		return () => composer?.removeEventListener("keydown", onKey, true);
	}, [actions]);
	return <span hidden ref={marker} />;
}
