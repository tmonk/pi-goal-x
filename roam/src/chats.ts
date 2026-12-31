// One chat, in pi and in Roam. pi keeps each chat in a file of its own on the machine the session works on; Roam keeps
// it in its database. A Roam session and its pi file are kept in step: what is said on one side is added to the other,
// with the goal the chat is on.
import { randomUUID } from "node:crypto";
import type { BACKGROUND_CONTEXT } from "@earendil-works/pi-roam/v1";
import type { ExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
import type { PiChat } from "./contract.ts";

type Context = typeof BACKGROUND_CONTEXT;
/** The plugin's chip in the chat (`Note` in contract.ts). */
const NOTE = "pi-goal-x.note";
type Part = { type: string; text?: string };
type Message = { role: string; content: string | Part[]; timestamp?: number };
/** A Roam transcript entry, as far as a chat needs one. `head` is where the model's context starts from. */
export type ChatEntry = { kind: string; model?: Message[]; data?: unknown; head?: number | "self" };
type PiEntry = { type: string; id?: string; parentId?: string | null; [key: string]: unknown };

/** A message someone typed, shown with where it came from. Without an author Roam says an agent wrote it. */
const TYPED = { kind: "pi.harness.input", data: { author: { kind: "plugin", plugin: "pi-goal-x", name: "From pi" } } };
/**
 * Roam shows a typed message without its first part, which says who sent it. What someone typed in pi is from the
 * person, or the agent would not take it as theirs; what pi added for itself is not.
 */
const sent = (content: Message["content"], by = PLUGIN): Part[] => [{ type: "text", text: by }, ...(typeof content === "string" ? [{ type: "text", text: content }] : content)];
const PLUGIN = '<sender kind="plugin" name="From pi"/>';
const PERSON = '<sender kind="person" person="pi" name="The same user, writing in pi"/>';
const KINDS: Record<string, string> = { user: TYPED.kind, assistant: "pi.assistant", toolResult: "pi.tool-result" };
/** In a pi file, the Roam session that keeps it in step. */
const LINKED = "pi-goal-x-roam";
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

const ourId = () => randomUUID().slice(0, 8);
const line = (entry: PiEntry) => `${JSON.stringify(entry)}\n`;
const append = async (env: ExecutionEnv, path: string, entries: PiEntry[], context: Context) => {
	const written = await env.appendFile(path, entries.map(line).join(""), context);
	if (!written.ok) throw written.error;
};
const focusOf = (path: PiEntry[]) => (path.findLast((entry) => entry.type === "custom" && entry.customType === "pi-goal-focus")?.data as { focusedGoalId?: string | null } | undefined)?.focusedGoalId;

/**
 * pi's chats that no Roam session keeps yet, among the newest fifty. Oldest first: sessions made in that order list the
 * newest on top. `goal` names a goal, for a chat nothing was typed in.
 */
export async function newPiChats(env: ExecutionEnv, folder: string, goal: (id: string) => Promise<string | undefined>, context: Context): Promise<PiChat[]> {
	const { cwd, dir, own } = await chatFolder(env, folder, context);
	const listed = await env.listDir(dir, context);
	if (!listed.ok) {
		if (listed.error.code === "not_found") return [];
		throw listed.error;
	}
	const chats: PiChat[] = [];
	for (const file of listed.value.filter((item) => item.name.endsWith(".jsonl")).sort((a, b) => b.mtimeMs - a.mtimeMs).slice(0, 50)) {
		const text = await read(env, `${dir}/${file.name}`, context);
		// A chat Roam already has is known without reading it through.
		if (text.includes(`"customType":"${LINKED}"`)) continue;
		const entries = lines(text);
		if (!own && entries[0]?.cwd !== cwd) continue;
		const path = branch(entries);
		// A chat is worth keeping once the agent has answered in it, as for one started in Roam.
		if (!path.some((entry) => (entry.message as Message | undefined)?.role === "assistant")) continue;
		const said = (role: string) => path.map((entry) => entry.message as Message | undefined).flatMap((message) => (message?.role === role ? [message.content] : []));
		// A chat that a goal ran by itself, or that drafted one, has nothing of its own typed in it: the goal names it.
		const typed = said("user").find((content) => asked(content) === content && textOf(content).trim());
		const on = focusOf(path.filter((entry) => focusOf([entry])));
		const other = () => [...said("user").map((content) => textOf(asked(content))), ...said("assistant").map((content) => textOf(content))].find((text) => text.trim());
		const title = ((path.findLast((entry) => entry.type === "session_info")?.name as string | undefined) || textOf(typed) || (on && (await goal(on))) || other() || "Chat from pi").replace(/\s+/g, " ").trim();
		chats.push({ file: file.name, title: title.length > 80 ? `${title.slice(0, 79)}…` : title });
	}
	return chats.reverse();
}

/** A goal's first line, from its file in the project, open or archived. */
export async function goalTitle(env: ExecutionEnv, folder: string, id: string, context: Context): Promise<string | undefined> {
	for (const dir of [`${folder}/.pi/goals`, `${folder}/.pi/goals/archived`]) {
		const listed = await env.listDir(dir, context);
		const file = listed.ok ? listed.value.find((item) => item.name.endsWith(`_${id}.md`)) : undefined;
		if (!file) continue;
		const text = await env.readTextFile(`${dir}/${file.name}`, context);
		return text.ok ? /^# Goal Prompt\s*\n(.+)$/m.exec(text.value)?.[1]?.trim() : undefined;
	}
}

/** The goal pi's chat is on, while a pi process is in the middle of a run in it. */
export async function piRun(env: ExecutionEnv, folder: string, file: string, context: Context): Promise<{ goalId?: string | null } | undefined> {
	const { dir } = await chatFolder(env, folder, context);
	const quoted = `'${`${dir}/${file}`.replaceAll("'", `'\\''`)}'`;
	const running = await shell(env, folder, `read pid host < ${quoted}.running && [ "$host" = "$(hostname)" ] && kill -0 "$pid" && echo busy || true`, context);
	if (running.trim() !== "busy") return undefined;
	return { goalId: focusOf(branch(lines(await read(env, `${dir}/${file}`, context)))) };
}

/** Whether pi was killed in the middle of a run in this chat: its mark is left, and the process is gone. */
async function killed(env: ExecutionEnv, folder: string, path: string, context: Context) {
	const quoted = `'${path.replaceAll("'", `'\\''`)}'`;
	return (await shell(env, folder, `read pid host < ${quoted}.running && [ "$host" = "$(hostname)" ] && ! kill -0 "$pid" 2>/dev/null && echo dead || true`, context)).trim() === "dead";
}

/** Results for the calls a killed pi never answered, so that what was cut off can be seen. */
function cutOff(path: PiEntry[], brought: ReturnType<typeof fromPi>) {
	const at = path.findLastIndex((entry) => (entry.message as Message | undefined)?.role === "assistant");
	const calls = ((path[at]?.message as { content?: (Part & { id?: string; name?: string })[] } | undefined)?.content ?? []).filter((part) => part.type === "toolCall");
	const answered = new Set(path.slice(at + 1).map((entry) => (entry.message as { toolCallId?: string } | undefined)?.toolCallId));
	const after = brought.findLastIndex((entry) => entry.from === path[at]?.id);
	if (after < 0) return;
	const stopped = calls.filter((call) => !answered.has(call.id)).map((call) => ({ from: `stopped-${call.id}`, kind: KINDS.toolResult!, data: { diagnostics: [] }, model: [{ role: "toolResult", toolCallId: call.id, toolName: call.name, content: [{ type: "text", text: "Stopped before it finished." }], isError: true, timestamp: Date.now() } as unknown as Message] }));
	brought.splice(after + 1, 0, ...stopped);
}

/** A `/goal` or `/goal-tweak` in pi writes the agent its instructions as a message; Roam gets what was asked for. */
function asked(content: Message["content"]) {
	const said = textOf(content);
	if (!/^\[GOAL (CONFIRMATION|TWEAK DRAFT)/.test(said)) return content;
	const change = /\nUser request:\n(.*)/.exec(said)?.[1];
	return said.startsWith("[GOAL TWEAK") ? `Asked in pi to change the goal${change ? `: ${change}` : "."}` : "Started drafting a goal in pi.";
}

/**
 * The entries Roam can show now. A command pi is still running has no result yet, and Roam would show it as failed:
 * it waits, with what follows it, until the result is there.
 */
function settled(path: PiEntry[]) {
	const messages = path.map((entry) => (entry.type === "message" ? (entry.message as Message & { toolCallId?: string }) : undefined));
	const at = messages.findLastIndex((message) => message?.role === "assistant");
	const calls = (messages[at]?.content as (Part & { id?: string })[] | undefined)?.filter((part) => part.type === "toolCall") ?? [];
	const answered = new Set(messages.slice(at + 1).map((message) => message?.toolCallId));
	return calls.every((call) => answered.has(call.id)) || messages.slice(at + 1).some((message) => message?.role === "user") ? path : path.slice(0, at);
}

type Call = Part & { name?: string; arguments?: { questions?: { question: string; options?: string[] }[]; objective?: string; tasks?: { title: string }[] } };

/** The question or confirmation pi is waiting on, in words, so that it can be seen here too. */
function question(path: PiEntry[]): { id: string; text: string } | undefined {
	const entry = path.findLast((item) => (item.message as Message | undefined)?.role === "assistant");
	const calls = (entry?.message as { content: Call[] } | undefined)?.content.filter((part) => part.type === "toolCall") ?? [];
	for (const { name, arguments: asked } of calls) {
		const list = (items: string[]) => items.map((item) => `- ${item}`).join("\n");
		const tasks = asked?.tasks?.length ? list(asked.tasks.map((task) => task.title)) : "";
		const text =
			name === "goal_questionnaire" && asked?.questions
				? `pi is waiting for your answer:\n\n${list(asked.questions.map((one) => (one.options?.length ? `${one.question} (${one.options.join(" / ")})` : one.question)))}\n\nAnswer in pi, or send /goal here and continue the draft.`
				: name === "propose_goal_draft" && asked?.objective
					? `pi is waiting for you to confirm this goal:\n\n${asked.objective}${tasks && `\n\n${tasks}`}\n\nConfirm it in pi, or send /goal here and continue the draft.`
					: name === "set_goal_tasks" && tasks
						? `pi is waiting for you to confirm these tasks:\n\n${tasks}\n\nConfirm them in pi, or ask for them here.`
						: undefined;
		if (text) return { id: entry!.id!, text };
	}
}

/** What pi added, as Roam entries. A `head` is the pi id of the first entry kept. */
function fromPi(path: PiEntry[], person: string) {
	const entries: (Omit<ChatEntry, "head"> & { from: string; head?: string | "self" })[] = [];
	for (const entry of path) {
		const from = entry.id!;
		const at = Date.parse(String(entry.timestamp)) || Date.now();
		const user = (content: Message["content"], by?: string) => entries.push({ from, ...TYPED, model: [{ role: "user", content: sent(content, by), timestamp: at }] });
		if (entry.type === "message") {
			const message = entry.message as Message & { command?: string; output?: string; excludeFromContext?: boolean };
			const kind = KINDS[message.role];
			if (kind) entries.push({ from, kind, model: [kind !== TYPED.kind ? message : { ...message, content: asked(message.content) === message.content ? sent(message.content, person) : sent(asked(message.content)) }], ...(kind === "pi.tool-result" && { data: { diagnostics: [] } }), ...(kind === TYPED.kind && { data: TYPED.data }) });
			else if (message.role === "bashExecution" && !message.excludeFromContext) user(`Ran \`${message.command}\`\n\`\`\`\n${message.output}\n\`\`\``, person);
		} else if (entry.type === "custom_message" && entry.customType !== "pi-goal-audit-event") {
			// (An audit's notes are for pi's screen: the verdict and report are in the step's result.)
			// The goal's text is left behind: Roam puts the goal on every request itself. That the run was asked to go
			// on stays, or the answer would follow nothing.
			user(entry.customType === "pi-goal-event" ? "Continue the goal." : (entry.content as Message["content"]));
		} else if (entry.type === "branch_summary") {
			user(String(entry.summary));
		} else if (entry.type === "compaction") {
			entries.push({ from, kind: "pi.compaction", model: [{ role: "user", content: SUMMARY.join(String(entry.summary)), timestamp: at }], data: { reason: "manual" }, head: entry.firstKeptEntryId === entry.id ? "self" : String(entry.firstKeptEntryId) });
		}
	}
	return entries;
}

/** What a Roam session knows about its pi file: how far each side has been told about the other. */
export type Link = {
	file: string;
	/** Every entry the pi file held at the last look: what is new in it is what pi added. */
	seen: string[];
	/** How many Roam entries pi has. */
	count: number;
	/** Roam entry ids and the pi ids of the same messages, which summaries point at. */
	ids: [number | string, string][];
	/** The pi entry whose question has been shown in Roam while it waits. */
	asked?: string;
	/** The goal pi was last told the chat is on. */
	goalId?: string | null;
};
type Record_ = Omit<ChatEntry, "head"> & { id: number | string; head?: number | string };

/** A Roam session's side of the sync. */
export type Here = {
	session: string;
	records(): Promise<Record_[]>;
	/** Adds entries to the Roam chat and answers their ids. A `head` of `{ at }` is the entry added at that place. */
	add(entries: (Omit<ChatEntry, "head"> & { head?: number | string | { at: number } })[]): Promise<(number | string)[]>;
	/** The goal the Roam session is on, with what pi's focus entry needs. */
	focus: { focusedGoalId: string | null; storageRoot?: string };
};

/** Records as pi entries, following `parent`. */
function toPi(records: readonly Record_[], parent: string | null, ids: Map<number | string, string>) {
	const out: PiEntry[] = [];
	const add = (type: string, rest: object, id = ourId(), at = Date.now()) => {
		out.push({ type, id, parentId: parent, timestamp: new Date(at).toISOString(), ...rest });
		parent = id;
	};
	for (const record of records) {
		const id = ourId();
		if (record.kind === "pi.compaction" || record.kind === "pi.reset") {
			const said = textOf(record.model?.[0]?.content);
			const summary = said.startsWith(SUMMARY[0]) ? said.slice(SUMMARY[0].length, -SUMMARY[1].length) : said || "The conversation started afresh here.";
			add("compaction", { summary, firstKeptEntryId: (record.head !== record.id && ids.get(record.head!)) || id, tokensBefore: 0 }, id);
			continue;
		}
		for (const message of record.model ?? []) {
			if (!KINDS[message.role]) continue;
			const content = message.role === "user" && Array.isArray(message.content) ? message.content.filter((part) => !part.text?.startsWith("<sender ")) : message.content;
			const own = ourId();
			ids.set(record.id, own);
			add("message", { message: { ...message, content } }, own, message.timestamp);
		}
	}
	return out;
}

/**
 * Brings a Roam chat and its pi file into step, both ways. Without a link the chat gets a pi file of its own. Answers
 * the link as it now stands, and the goal pi moved the chat to, if it did.
 */
export async function sync(env: ExecutionEnv, folder: string, link: Link | null, here: Here, context: Context): Promise<{ link: Link; goalId?: string | null }> {
	const { cwd, dir } = await chatFolder(env, folder, context);
	let records = await here.records();
	const ids = new Map(link?.ids);
	const focused = (parent: string | null): PiEntry => ({ type: "custom", id: ourId(), parentId: parent, timestamp: new Date().toISOString(), customType: "pi-goal-focus", data: { version: 1, reason: "selected", ...here.focus } });

	if (!link) {
		const now = new Date().toISOString();
		const file = `${now.replace(/[:.]/g, "-")}_${randomUUID()}.jsonl`;
		const first: PiEntry = { type: "custom", id: ourId(), parentId: null, timestamp: now, customType: LINKED, data: { session: here.session } };
		const said = toPi(records, first.id!, ids);
		const title = textOf(said.map((entry) => entry.message as Message | undefined).find((message) => message?.role === "user")?.content).replace(/\s+/g, " ").trim().slice(0, 60);
		const named: PiEntry = { type: "session_info", id: ourId(), parentId: said.at(-1)?.id ?? first.id, timestamp: now, name: `From Pi Roam: ${title || "chat"}` };
		const goal = focused(named.id!);
		const made = await env.createDir(dir, { recursive: true }, context);
		if (!made.ok) throw made.error;
		const written = await env.writeFile(`${dir}/${file}`, [{ type: "session", version: 3, id: file.slice(-42, -6), timestamp: now, cwd }, first, ...said, named, goal].map(line).join(""), context);
		if (!written.ok) throw written.error;
		return { link: { file, seen: [first, ...said, named, goal].map((entry) => entry.id!), count: records.length, ids: [...ids], goalId: here.focus.focusedGoalId } };
	}

	const path = `${dir}/${link.file}`;
	const there = await env.readTextFile(path, context);
	// Deleted in pi: the Roam chat stays, and no new file is made for it.
	if (!there.ok) {
		if (there.error.code === "not_found") return { link };
		throw there.error;
	}
	const entries = lines(there.value);
	const pi = branch(entries);
	// Only what pi added, on the way it is on now. A pi left open goes on from before Roam's last words, and so does
	// going back in /tree: neither may repeat or drop anything here.
	const seen = new Set(link.seen);
	// Its copies of Roam's own words, kept on its way, are not new.
	const copies = new Set(pi.flatMap((entry) => (entry.customType === "pi-goal-x-roam-copy" ? (entry.data as { ids: string[] }).ids : [])));
	const held = settled(pi);
	const dead = held.length < pi.length && (await killed(env, folder, path, context));
	const shown = new Set((dead ? pi : held).map((entry) => entry.id));
	const waiting = new Set(pi.flatMap((entry) => (shown.has(entry.id) || seen.has(entry.id!) ? [] : [entry.id!])));
	const fresh = pi.filter((entry) => !seen.has(entry.id!) && !copies.has(entry.id!) && !waiting.has(entry.id!));
	const unsent = records.slice(link.count);
	// The person as Roam already names them here, if it does.
	const known = records.flatMap((record) => record.model ?? []).map((message) => (typeof message.content === "string" ? "" : (message.content[0]?.text ?? "")));
	const brought = fromPi(fresh, known.findLast((text) => text.startsWith('<sender kind="person"') && !text.includes('person="pi"')) ?? PERSON);
	if (dead) cutOff(pi, brought);
	let goalId = focusOf(fresh);
	// pi holds back what waits on an answer, so the question is brought over by itself, once.
	const waits = [...waiting].length ? question(pi) : undefined;
	if (waits && waits.id !== link.asked) {
		const message = pi.find((entry) => entry.id === waits.id)!.message as Message;
		brought.push({ from: `asks-${waits.id}`, kind: "pi.assistant", model: [{ ...message, content: [{ type: "text", text: waits.text }], stopReason: "stop" } as Message] });
	}
	if (brought.length) {
		const places = new Map(brought.map((entry, place) => [entry.from, place]));
		const roam = new Map([...ids].map(([id, own]) => [own, id]));
		// The note goes first: Roam dates a chat by its newest entry, which has to be pi's message, with pi's time on it.
		const added = await here.add([
			{ kind: NOTE, data: { title: link.seen.length ? "Continued in pi" : "Chat from pi" } },
			...brought.map(({ from, head, ...entry }) => ({ ...entry, ...(head !== undefined && { head: head === "self" ? head : places.has(head) ? { at: places.get(head)! + 1 } : (roam.get(head) ?? "self") }) })),
		]);
		brought.forEach((entry, place) => ids.set(added[place + 1]!, entry.from));
		records = await here.records();
	}
	let leaf = pi.at(-1)?.id ?? null;
	const out = toPi(unsent, leaf, ids);
	leaf = out.at(-1)?.id ?? leaf;
	// Told when Roam moved the chat to another goal. Never when it has only not taken up pi's yet.
	if (goalId === undefined && link.goalId !== undefined && here.focus.focusedGoalId !== link.goalId) out.push(focused(leaf));
	if (out.length) await append(env, path, out, context);
	return { link: { file: link.file, seen: [...entries, ...out].flatMap((entry) => (entry.id && entry.type !== "session" && !waiting.has(entry.id) ? [entry.id] : [])), count: records.length, ids: [...ids], asked: waits?.id ?? link.asked, goalId: here.focus.focusedGoalId }, ...(goalId !== undefined && { goalId }) };
}

/** Takes up a pi chat for a Roam session: marks it as kept, and answers a link that `sync` brings it over with. */
export async function linkPi(env: ExecutionEnv, folder: string, file: string, session: string, count: number, context: Context): Promise<Link> {
	if (/[/\\]/.test(file) || !file.endsWith(".jsonl")) throw new Error("That is not a pi chat.");
	const { dir } = await chatFolder(env, folder, context);
	const pi = branch(lines(await read(env, `${dir}/${file}`, context)));
	await append(env, `${dir}/${file}`, [{ type: "custom", id: ourId(), parentId: pi.at(-1)?.id ?? null, timestamp: new Date().toISOString(), customType: LINKED, data: { session } }], context);
	return { file, seen: [], count, ids: [] };
}

/** Whether pi is used on the session's machine at all: without it there is nothing to keep in step. */
export const hasPi = async (env: ExecutionEnv, folder: string, context: Context) =>
	// Nobody opens pi in a scratch folder Roam made (`scratch` in Pi's data folder), so its chats stay out of pi's list.
	(await shell(env, folder, 'case "$(pwd -P)" in */[Pp]i/scratch/*) ;; *) test -d "${PI_CODING_AGENT_DIR:-$HOME/.pi/agent}" && echo yes || true ;; esac', context)).trim() === "yes";
