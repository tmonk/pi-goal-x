/**
 * A chat that Pi Roam has too: Roam adds what is said there to this session's file. pi reads a session file once, so
 * it reads the file again when Roam adds to it; it would otherwise miss those turns and go on from before them.
 */
import { existsSync, mkdirSync, readFileSync, rmSync, unwatchFile, watchFile, writeFileSync } from "node:fs";
import { hostname } from "node:os";
import { dirname, join } from "node:path";
import type { ExtensionContext, SessionManager } from "@earendil-works/pi-coding-agent";
import { isStaleExtensionContextError } from "./goal-session-safety.ts";
import { t } from "./i18n/index.ts";

/** pi's own session manager, which can open the file it has again. A host without that keeps what it has. */
type Manager = SessionManager;

export function readRoamChat(ctx: ExtensionContext): void {
	const manager = ctx.sessionManager as unknown as Manager;
	const file = manager.getSessionFile();
	if (!file || !manager.setSessionFile || !ctx.isIdle()) return;
	let text: string;
	try {
		text = readFileSync(file, "utf8");
	} catch {
		return; // pi writes a new chat's file only once it has something to keep.
	}
	// Only a chat Pi Roam keeps in step can have gained turns since pi read it.
	if (!text.includes('"customType":"pi-goal-x-roam"')) return;
	const added = text.split("\n").flatMap((line) => {
		const id = /^\{"type":"(?:message|compaction|custom|session_info)","id":"([^"]+)"/.exec(line)?.[1];
		return id !== undefined && !manager.getEntry(id) ? [JSON.parse(line) as Added] : [];
	});
	if (!added.length) return;
	const leaf = manager.getLeafId();
	manager.setSessionFile(file);
	keepBoth(manager, leaf, added);
	if (ctx.hasUI) ctx.ui.notify([t("Read in what was said in Pi Roam."), ...added.flatMap(shown)].join("\n"), "info");
}

type Added = { type: string; id: string; message?: Parameters<Manager["appendMessage"]>[0] };

/**
 * When pi went on while Roam was being spoken to, neither follows from the other. pi stays on its own way and takes
 * copies of Roam's words onto the end of it, noting them so that Roam does not take them for new ones.
 */
function keepBoth(manager: Manager, leaf: string | null, added: Added[]): void {
	const path = new Set(manager.getBranch().map((entry) => entry.id));
	if (!leaf || (path.has(leaf) && added.every((entry) => path.has(entry.id)))) return;
	manager.branch(leaf);
	const copies = added.flatMap((entry) => (entry.type === "message" && entry.message ? [manager.appendMessage(entry.message)] : []));
	if (copies.length) manager.appendCustomEntry("pi-goal-x-roam-copy", { ids: copies });
}

/** What was said, to show: pi does not draw entries it did not write itself. */
function shown({ message }: Added): string[] {
	if (message?.role !== "user" && message?.role !== "assistant") return [];
	const { content } = message;
	const said = (typeof content === "string" ? content : content.map((part) => (part.type === "text" ? part.text : "")).join(" ")).replace(/\s+/g, " ").trim();
	return said ? [`${message.role === "user" ? t("You") : t("Agent")}: ${said.length > 200 ? `${said.slice(0, 199)}…` : said}`] : [];
}

/**
 * Which process has this session's run, for as long as it lasts: beside the chat, so that Pi Roam does not do the same
 * work while pi is at it, and beside the goals, where a killed pi leaves it and so is known from a working one.
 */
export function runner(ctx: ExtensionContext, running: boolean): void {
	const goals = join(ctx.cwd, ".pi", "goals");
	const chat = ctx.sessionManager.getSessionFile?.();
	const files = [chat && `${chat}.running`, existsSync(goals) && join(goals, ".locks", `${ctx.sessionManager.getSessionId()}.pi`)];
	for (const file of files) {
		if (!file) continue;
		try {
			if (!running) rmSync(file, { force: true });
			else {
				mkdirSync(dirname(file), { recursive: true });
				writeFileSync(file, `${process.pid} ${hostname()}\n`);
			}
		} catch {
			// A folder that cannot be written to has nothing Roam could add to it either.
		}
	}
}

/** How to stop watching each chat, by the session manager that has it open. */
const watching = new WeakMap<object, () => void>();

/**
 * Reads Roam's words in as they arrive, so that whatever is done next in pi, a command or a goal's own run included,
 * goes on from them.
 */
export function onRoamChat(event: "session_start" | "input" | "agent_start" | "agent_settled" | "session_shutdown", ctx: ExtensionContext): void {
	// A message can be typed before the watch has seen Roam's last words, and the watch leaves a running pi alone.
	if (event === "input" || event === "agent_start" || event === "agent_settled") {
		try {
			if (event !== "input") runner(ctx, event === "agent_start");
			if (event !== "agent_start") readRoamChat(ctx);
		} catch (error) {
			// The run can end after its session was replaced or reloaded: the new one reads for itself.
			if (!isStaleExtensionContextError(error)) throw error;
		}
		return;
	}
	const manager = ctx.sessionManager;
	watching.get(manager)?.();
	const file = event === "session_start" ? manager.getSessionFile() : undefined;
	if (!file) return;
	const look = () => {
		try {
			readRoamChat(ctx);
		} catch {
			unwatchFile(file, look); // The session this context belongs to is gone.
		}
	};
	look(); // Roam may have added to it since pi opened it.
	watchFile(file, { interval: 500, persistent: false }, look);
	watching.set(manager, () => unwatchFile(file, look));
}
