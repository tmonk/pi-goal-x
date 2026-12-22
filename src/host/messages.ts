// Between Durable's messages and the ones pi hands an extension: pi keeps an extension's own messages with the role
// "custom", and sends them to the model as the user's.
import type { Message } from "@earendil-works/pi-roam/v1/worker";
import type { Sent } from "./pi.ts";

type Custom = NonNullable<Sent["custom"]>;
export type PiMessage = Message | ({ role: "custom"; content: string; timestamp: number } & Custom);

/** What a person or the extension said, without the blocks Pi Roam puts around it. */
export function saidText(message: Message): string {
	if (message.role !== "user") return "";
	if (typeof message.content === "string") return message.content;
	return message.content
		.flatMap((part) => (part.type === "text" && !/^<(sender|chat)[ >]/.test(part.text) ? [part.text] : []))
		.join("");
}

export function toPi(messages: readonly Message[], sent: Readonly<Record<string, Custom>>, rewrites: Readonly<Record<string, string>>): PiMessage[] {
	return messages.map((message): PiMessage => {
		if (message.role !== "user") return message;
		const rewrite = rewrites[String(message.timestamp)];
		const text = rewrite ?? saidText(message);
		const custom = sent[text];
		if (custom) return { role: "custom", content: text, timestamp: message.timestamp, ...custom };
		return rewrite === undefined ? message : { role: "user", content: [{ type: "text", text }], timestamp: message.timestamp };
	});
}

export function fromPi(messages: readonly PiMessage[]): Message[] {
	return messages.map((message): Message => {
		if (message.role !== "custom") return message;
		const content = typeof message.content === "string" ? [{ type: "text" as const, text: message.content }] : message.content;
		return { role: "user", content, timestamp: message.timestamp };
	});
}
