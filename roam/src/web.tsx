// pi-goal-x in the Pi Roam page: the form of a question card, the goal chip and the Goal side view.
import { Button, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { defineFacet, Translations } from "@earendil-works/pi-roam/v1";
import { type RequestFormProps, requestForm, TaskAltIcon } from "@earendil-works/pi-roam/v1/web";
import { composerPart, SessionParts, sidePart } from "@earendil-works/pi-roam/v1/web/transcript";
import { useState } from "react";
import { DIALOGS } from "./contract.ts";
import { goalCards } from "./cards.tsx";
import { goalCommands } from "./commands.tsx";
import { GoalSide } from "./contract.web.ts";
import { messages } from "./messages.ts";
import { plain } from "./plain.ts";
import { inline, Prose } from "./prose.tsx";
import { CommandSource, SendGoalCommand } from "./send.tsx";
import { GoalChip, GoalPane } from "./panel.tsx";
import { goalPlugin } from "./plugin.ts";

type Props = RequestFormProps<{ question: string; choices?: string[] | undefined }, { text: string }>;

/** A choice is a sentence: it wraps where a button's label would be cut off. */
const WRAP = { height: "auto", maxWidth: "100%", overflowWrap: "anywhere", textAlign: "left", whiteSpace: "normal" } as const;

function DialogForm({ input, canAnswer, pending, answer, status }: Props) {
	const [text, setText] = useState("");
	const disabled = !canAnswer || pending;
	// Once answered, Pi Roam's card shows the answer, and the question has done its work.
	if (status !== "open") return null;
	// pi's questions head their parts with `=== Name ===`.
	const question = plain(input.question.split("\n").slice(1).join("\n")).replace(/^=== (.+) ===$/gm, "**$1**");
	return (
		<Stack gap="small">
			<Prose text={question} />
			{input.choices ? (
				input.choices.map((choice) => (
					<Button key={choice} disabled={disabled} onClick={() => void answer({ text: choice })} style={WRAP}>
						{inline(choice)}
					</Button>
				))
			) : (
				<>
					<TextArea aria-label={input.question} value={text} onChange={(event) => setText(event.currentTarget.value)} />
					<Button disabled={disabled || text.trim() === ""} onClick={() => void answer({ text: text.trim() })}>
						Send
					</Button>
				</>
			)}
		</Stack>
	);
}

export default defineFacet((_host, self) => {
	for (const type of DIALOGS) requestForm(self, type, DialogForm);
	goalCommands(self);
	goalCards(self);
	composerPart(self, {
		slot: "suggestions",
		part: goalPlugin.id("commands"),
		trigger: { character: "/", position: "start" },
		completes: { kind: "text", title: messages.message("goals"), source: CommandSource },
	});
	self.contribute(SessionParts, [sidePart({ token: GoalSide, title: messages.message("goal"), icon: TaskAltIcon, component: GoalPane })]);
	composerPart(self, { slot: "below", part: goalPlugin.id("goal"), component: GoalChip });
	composerPart(self, { slot: "below", part: goalPlugin.id("send"), component: SendGoalCommand });
	self.contribute(Translations, messages.translations);
});
