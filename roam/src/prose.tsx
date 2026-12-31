// What a person or a model wrote, as Markdown that keeps its line breaks, in the type Pi Roam's answers use.
import { Markdown } from "@earendil-works/elanor-markdown/react";
import type { CSSProperties } from "react";

const STYLE = {
	"--semantic-typography-prose-primary-font-family": "var(--semantic-typography-ui-primary-font-family)",
	"--semantic-typography-prose-secondary-font-family": "var(--semantic-typography-ui-secondary-font-family)",
	overflowWrap: "anywhere",
} as CSSProperties;

/** One line with its `code` set as code, for where Markdown blocks do not fit. */
export const inline = (text: string) => text.split(/`([^`]+)`/).map((part, at) => (at % 2 ? <code key={at}>{part}</code> : part));

export function Prose({ text }: { text: string }) {
	return (
		<div style={STYLE}>
			<Markdown breaks text={text} />
		</div>
	);
}
