/**
 * A chat that Pi Roam has too: Roam adds what is said there to this session's file. pi reads a session file once, so
 * before it goes on it reads the file again; it would otherwise miss those turns and go on from before them.
 */
import { readFileSync } from "node:fs";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { t } from "./i18n/index.ts";

export function readRoamChat(ctx: ExtensionContext): void {
	// pi's own session manager, which can open the file it has again. A host without that keeps what it has.
	const manager = ctx.sessionManager as ExtensionContext["sessionManager"] & { setSessionFile?(file: string): void };
	const file = manager.getSessionFile();
	// Only a chat Pi Roam keeps in step can have gained turns since pi read it.
	if (!ctx.isIdle() || !file || !manager.setSessionFile || !manager.getEntries().some((entry) => entry.type === "custom" && entry.customType === "pi-goal-x-roam")) return;
	const added = readFileSync(file, "utf8").split("\n").some((line) => {
		const id = /^\{"type":"(?:message|compaction|custom|session_info)","id":"([^"]+)"/.exec(line)?.[1];
		return id !== undefined && !manager.getEntry(id);
	});
	if (!added) return;
	manager.setSessionFile(file);
	if (ctx.hasUI) ctx.ui.notify(t("Read in what was said in Pi Roam."), "info");
}
