/**
 * A chat that Pi Roam has too: Roam adds what is said there to this session's file. pi reads a session file once, so
 * it reads the file again when Roam adds to it; it would otherwise miss those turns and go on from before them.
 */
import { readFileSync, unwatchFile, watchFile } from "node:fs";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { t } from "./i18n/index.ts";

/** pi's own session manager, which can open the file it has again. A host without that keeps what it has. */
type Manager = ExtensionContext["sessionManager"] & { setSessionFile?(file: string): void };

export function readRoamChat(ctx: ExtensionContext): void {
	const manager = ctx.sessionManager as Manager;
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
	const added = text.split("\n").some((line) => {
		const id = /^\{"type":"(?:message|compaction|custom|session_info)","id":"([^"]+)"/.exec(line)?.[1];
		return id !== undefined && !manager.getEntry(id);
	});
	if (!added) return;
	manager.setSessionFile(file);
	if (ctx.hasUI) ctx.ui.notify(t("Read in what was said in Pi Roam."), "info");
}

/** How to stop watching each chat, by the session manager that has it open. */
const watching = new WeakMap<object, () => void>();

/**
 * Reads Roam's words in as they arrive, so that whatever is done next in pi, a command or a goal's own run included,
 * goes on from them.
 */
export function onRoamChat(event: "session_start" | "input" | "session_shutdown", ctx: ExtensionContext): void {
	// A message can be typed before the watch has seen Roam's last words.
	if (event === "input") return readRoamChat(ctx);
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
