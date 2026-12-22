/**
 * Task templates: markdown files in `.pi/goal-templates/` (project) and
 * `<agent folder>/goal-templates/` (global). The file name is the template name,
 * and a project template beats a global one with the same name.
 * `/goal #bugfix login fails` drafts with the `bugfix` template. The template goes
 * into the draft message, after the cached prefix.
 */
import * as fs from "node:fs";
import * as path from "node:path";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { resolveAgentDir } from "./settings/files.ts";
import { t } from "./i18n/index.ts";

const BODY_MAX_CHARS = 8_000;
const FRONT_MATTER = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?/;
const NAME = /^[a-z0-9-]{1,32}$/;

export interface GoalTemplate { name: string; description?: string; body: string }

function readFolder(folder: string, into: Map<string, GoalTemplate>): void {
	let files: string[];
	try { files = fs.readdirSync(folder); } catch { return; }
	for (const file of files.sort()) {
		const name = file.slice(0, -3);
		if (!file.endsWith(".md") || !NAME.test(name)) continue;
		try {
			const text = fs.readFileSync(path.join(folder, file), "utf8");
			const front = FRONT_MATTER.exec(text);
			const description = front && /^description:\s*(.+)$/m.exec(front[1]!)?.[1]?.trim();
			into.set(name, { name, ...(description ? { description } : {}), body: text.slice(front?.[0].length ?? 0).trim().slice(0, BODY_MAX_CHARS) });
		} catch { /* An unreadable file is not a template. */ }
	}
}

/** Every template, by name. Project templates are read last, so they win. */
export function listTemplates(cwd: string, env: NodeJS.ProcessEnv = process.env): Map<string, GoalTemplate> {
	const found = new Map<string, GoalTemplate>();
	readFolder(path.join(resolveAgentDir(env, undefined, cwd), "goal-templates"), found);
	readFolder(path.join(cwd, ".pi", "goal-templates"), found);
	return found;
}

/**
 * Pick the template for a /goal or /sisyphus start. `#name text` uses that
 * template only when a file with that exact name exists, so `#123 fix it` is
 * left alone. With no text, a terminal offers the list. Returns undefined when
 * the person cancels the list.
 */
export async function chooseTemplate(ctx: ExtensionContext, topic: string): Promise<{ topic: string; template?: string } | undefined> {
	const templates = listTemplates(ctx.cwd);
	if (!templates.size) return { topic };
	const named = /^#([a-z0-9-]{1,32})(?:\s+([\s\S]*))?$/.exec(topic.trim());
	const found = named && templates.get(named[1]!);
	if (found) return { topic: named[2]?.trim() ?? "", template: found.body };
	if (topic.trim() || !ctx.hasUI) return { topic };
	const none = t("No template");
	const label = (item: GoalTemplate) => `#${item.name}${item.description ? ` — ${item.description}` : ""}`;
	const sorted = [...templates.values()].sort((a, b) => a.name.localeCompare(b.name));
	const picked = await ctx.ui.select(t("Start from a template?"), [none, ...sorted.map(label)]);
	if (!picked) return undefined;
	const chosen = sorted.find(item => label(item) === picked);
	return { topic, ...(chosen ? { template: chosen.body } : {}) };
}
