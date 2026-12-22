// pi-goal-x in the Pi Roam page: the form of a dialog card.
import { Button, Stack, Text, TextArea } from "@earendil-works/elanor-react";
import { defineFacet } from "@earendil-works/pi-roam/v1";
import { type RequestFormProps, requestForm } from "@earendil-works/pi-roam/v1/web";
import { useState } from "react";
import { DIALOGS } from "./contract.ts";

type Props = RequestFormProps<{ question: string; choices?: string[] | undefined }, { text: string }>;

function DialogForm({ input, mine, canAnswer, pending, answer }: Props) {
	const [text, setText] = useState("");
	const disabled = !canAnswer || pending;
	return (
		<Stack gap="small">
			<Text style={{ whiteSpace: "pre-wrap" }}>{input.question}</Text>
			{mine != null ? (
				<Text>{mine.text}</Text>
			) : input.choices ? (
				input.choices.map((choice) => (
					<Button key={choice} disabled={disabled} onClick={() => void answer({ text: choice })}>
						{choice}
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
});
