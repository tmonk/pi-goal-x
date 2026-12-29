// A chat moves between pi and Roam. pi keeps each one in a file of its own on the machine the session works on; Roam
// keeps it in its database. The messages the model saw are what travels, with the goal the chat was on.
import { randomUUID } from "node:crypto";
import type { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { PiChat } from "./contract.ts";

type Context = typeof BACKGROUND_CONTEXT;
type Part = { type: string; text?: string };
type Message = { role: string; content: string | Part[]; timestamp?: number };
/** A Roam transcript entry, as far as a chat needs one. `head` is where the model's context starts from. */
export type ChatEntry = { kind: string; model?: Message[]; data?: unknown; head?: number | "self" };
type PiEntry = { type: string; id?: string; parentId?: string | null; [key: string]: unknown };

/** A message someone typed, shown with where it came from. Without an author Roam says an agent wrote it. */
const TYPED = { kind: "pi.harness.input", data: { author: { kind: "plugin", plugin: "pi-goal-x", name: "From pi" } } };
/** Roam shows a typed message without its first part, which says who sent it. */
const sent = (content: Message["content"]): Part[] => [{ type: "text", text: '<sender kind="plugin" name="From pi"/>' }, ...(typeof content === "string" ? [{ type: "text", text: content }] : content)];
const KINDS: Record<string, string> = { user: TYPED.kind, assistant: "pi.assistant", toolResult: "pi.tool-result" };
/** pi's words around a summary. */
const SUMMARY = ["The conversation history before this point was compacted into the following summary:\n\n<summary>\n", "\n</summary>"] as const;

const shell = async (env: ExecutionEnv, folder: string, command: string, context: Context) => {
	let said = "";
	const ran = await env.exec(command, { cwd: folder, onOutput: (text) => void (said += text) }, context);
	if (!ran.ok) throw ran.error;
	return said;
};
const read = async (env: ExecutionEnv, path: string, context: Context) => {
	const text = await env.readTextFile(path, context);
	if (!text.ok) throw text.error;
	return text.value;
};

/** Where pi keeps this folder's chats, by pi's own rules. `own` says the folder holds no other project's. */
async function chatFolder(env: ExecutionEnv, folder: string, context: Context) {
	const [cwd, set, agent, home] = (await shell(env, folder, 'printf "%s\\n%s\\n%s\\n%s" "$(pwd -P)" "$PI_CODING_AGENT_SESSION_DIR" "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}" "$HOME"', context)).split("\n") as [string, string, string, string];
	const settings = await env.readTextFile(`${agent}/settings.json`, context);
	let configured = set;
	try {
		if (!configured && settings.ok) configured = (JSON.parse(settings.value) as { sessionDir?: string }).sessionDir ?? "";
	} catch {}
	if (configured) return { cwd, dir: configured.replace(/^~(?=\/|$)/, home), own: false };
	return { cwd, dir: `${agent}/sessions/--${cwd.replace(/^[/\\]/, "").replace(/[/\\:]/g, "-")}--`, own: true };
}

const lines = (text: string) =>
	text.split("\n").flatMap((line) => {
		try {
			return line.trim() ? [JSON.parse(line) as PiEntry] : [];
		} catch {
			return [];
		}
	});

/** The entries from the start to where pi would go on: the last one written, back through its parents. */
function branch(entries: PiEntry[]) {
	const byId = new Map(entries.flatMap((entry) => (entry.id ? [[entry.id, entry] as const] : [])));
	const path: PiEntry[] = [];
	for (let at = entries.findLast((entry) => entry.type !== "session"); at; at = at.parentId ? byId.get(at.parentId) : undefined) {
		if (at.type === "session" || path.includes(at)) break;
		path.unshift(at);
	}
	return path;
}

const textOf = (content: Message["content"] | undefined) => (typeof content === "string" ? content : (content?.flatMap((part) => (part.type === "text" && !part.text?.startsWith("<sender ") ? [part.text ?? ""] : [])).join("\n") ?? ""));

/** The newest chats pi has in this folder. */
export async function piChats(env: ExecutionEnv, folder: string, context: Context): Promise<PiChat[]> {
	const { cwd, dir, own } = await chatFolder(env, folder, context);
	const listed = await env.listDir(dir, context);
	if (!listed.ok) {
		if (listed.error.code === "not_found") return [];
		throw listed.error;
	}
	const chats: PiChat[] = [];
	for (const file of listed.value.filter((item) => item.name.endsWith(".jsonl")).sort((a, b) => b.mtimeMs - a.mtimeMs)) {
		const entries = lines(await read(env, `${dir}/${file.name}`, context));
		if (!own && entries[0]?.cwd !== cwd) continue;
		const path = branch(entries);
		const name = path.findLast((entry) => entry.type === "session_info")?.name as string | undefined;
		const said = (role: string) => path.map((entry) => entry.message as Message | undefined).flatMap((message) => (message?.role === role ? [textOf(message.content)] : [])).find((text) => text.trim());
		if (!path.some((entry) => entry.type === "message")) continue;
		// A chat that a goal ran by itself has nothing typed in it: its first answer names it.
		const title = (name || said("user") || said("assistant") || "Chat with no words").replace(/\s+/g, " ").trim();
		chats.push({ file: file.name, title: title.length > 80 ? `${title.slice(0, 79)}…` : title, when: file.mtimeMs });
		if (chats.length === 8) break;
	}
	return chats;
}

/** A pi chat as Roam entries, and the goal it was on. A `head` is the index of the first entry kept. */
export async function fromPi(env: ExecutionEnv, folder: string, file: string, context: Context) {
	if (/[/\\]/.test(file) || !file.endsWith(".jsonl")) throw new Error("That is not a pi chat.");
	const { dir } = await chatFolder(env, folder, context);
	const path = branch(lines(await read(env, `${dir}/${file}`, context)));
	const entries: ChatEntry[] = [];
	const at = new Map<string, number>();
	const user = (content: Message["content"], timestamp: unknown) => entries.push({ ...TYPED, model: [{ role: "user", content: sent(content), timestamp: Date.parse(String(timestamp)) || Date.now() }] });
	let goalId: string | null | undefined;
	for (const entry of path) {
		if (entry.id) at.set(entry.id, entries.length);
		if (entry.type === "message") {
			const message = entry.message as Message & { command?: string; output?: string; excludeFromContext?: boolean };
			const kind = KINDS[message.role];
			if (kind) entries.push({ kind, model: [kind === TYPED.kind ? { ...message, content: sent(message.content) } : message], ...(kind === "pi.tool-result" && { data: { diagnostics: [] } }), ...(kind === TYPED.kind && { data: TYPED.data }) });
			else if (message.role === "bashExecution" && !message.excludeFromContext) user(`Ran \`${message.command}\`\n\`\`\`\n${message.output}\n\`\`\``, entry.timestamp);
		} else if (entry.type === "custom_message") {
			// The goal's text is left behind: Roam puts the goal on every request itself. That the run was asked to go
			// on stays, or the answer would follow nothing.
			user(entry.customType === "pi-goal-event" ? "Continue the goal." : (entry.content as Message["content"]), entry.timestamp);
		} else if (entry.type === "branch_summary") {
			user(String(entry.summary), entry.timestamp);
		} else if (entry.type === "compaction") {
			entries.push({ kind: "pi.compaction", model: [{ role: "user", content: SUMMARY.join(String(entry.summary)), timestamp: Date.parse(String(entry.timestamp)) || Date.now() }], data: { reason: "manual" }, head: at.get(String(entry.firstKeptEntryId)) ?? "self" });
		} else if (entry.type === "custom" && entry.customType === "pi-goal-focus") {
			goalId = (entry.data as { focusedGoalId?: string | null }).focusedGoalId ?? null;
		}
	}
	return { entries, goalId };
}

/** Writes a Roam chat where pi looks for them. `records` are the whole transcript, oldest first. */
export async function toPi(env: ExecutionEnv, folder: string, records: readonly (Omit<ChatEntry, "head"> & { id: unknown; head?: unknown })[], focus: object, context: Context) {
	const { cwd, dir } = await chatFolder(env, folder, context);
	const now = new Date();
	const id = randomUUID();
	const out: PiEntry[] = [{ type: "session", version: 3, id, timestamp: now.toISOString(), cwd }];
	const ids = new Map<unknown, string>();
	let parentId: string | null = null;
	const add = (type: string, rest: object, at = now.getTime()) => {
		const entry = { type, id: out.length.toString(16).padStart(8, "0"), parentId, timestamp: new Date(at).toISOString(), ...rest };
		out.push(entry);
		parentId = entry.id;
		return entry.id;
	};
	let title = "";
	for (const record of records) {
		if (record.kind === "pi.compaction" || record.kind === "pi.reset") {
			const said = textOf(record.model?.[0]?.content);
			const summary = said.startsWith(SUMMARY[0]) ? said.slice(SUMMARY[0].length, -SUMMARY[1].length) : said || "The conversation started afresh here.";
			const own = (out.length).toString(16).padStart(8, "0");
			add("compaction", { summary, firstKeptEntryId: (record.head !== record.id && ids.get(record.head)) || own, tokensBefore: 0 });
			continue;
		}
		for (const message of record.model ?? []) {
			if (!KINDS[message.role]) continue;
			const content = message.role === "user" && Array.isArray(message.content) ? message.content.filter((part) => !part.text?.startsWith("<sender ")) : message.content;
			if (message.role === "user") title ||= textOf(content).replace(/\s+/g, " ").trim().slice(0, 60);
			ids.set(record.id, add("message", { message: { ...message, content } }, message.timestamp ?? now.getTime()));
		}
	}
	add("custom", { customType: "pi-goal-focus", data: focus });
	add("session_info", { name: `From Pi Roam: ${title || "chat"}` });
	const made = await env.createDir(dir, { recursive: true }, context);
	if (!made.ok) throw made.error;
	const written = await env.writeFile(`${dir}/${now.toISOString().replace(/[:.]/g, "-")}_${id}.jsonl`, `${out.map((entry) => JSON.stringify(entry)).join("\n")}\n`, context);
	if (!written.ok) throw written.error;
}
