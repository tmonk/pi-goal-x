/** Task templates: discovery, project over global, #name only when it exists, and the draft message. */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { listTemplates, chooseTemplate } from "../extensions/goal-templates.ts";
import { clearGoalDrafting } from "../extensions/goal-drafting.ts";
import { startFixture, type Fixture } from "./support/extensibility-fixture.ts";

const BUGFIX = `---\ndescription: Fix a bug with a failing test first\n---\nStart with a task that writes a failing test.\nVerification contract: the new test passes. Verify command: \`npm test\`\n`;

function write(folder: string, name: string, text: string): void {
	fs.mkdirSync(folder, { recursive: true });
	fs.writeFileSync(path.join(folder, name), text);
}
const globalDir = (f: Fixture) => path.join(f.agent, "goal-templates");
const projectDir = (f: Fixture) => path.join(f.cwd, ".pi", "goal-templates");

test("templates are found in both folders; the project beats the global one of the same name", async () => {
	const f = await startFixture({});
	try {
		write(globalDir(f), "bugfix.md", BUGFIX);
		write(globalDir(f), "review.md", "Review it.");
		write(projectDir(f), "bugfix.md", "---\ndescription: Project way\n---\nProject steps.");
		const found = listTemplates(f.cwd, { PI_CODING_AGENT_DIR: f.agent });
		assert.deepEqual([...found.keys()].sort(), ["bugfix", "review"]);
		assert.deepEqual(found.get("bugfix"), { name: "bugfix", description: "Project way", body: "Project steps." });
		assert.deepEqual(found.get("review"), { name: "review", body: "Review it." });
	} finally { f.cleanup(); }
});

test("front matter gives the description and is not part of the body; the body is capped", async () => {
	const f = await startFixture({});
	try {
		write(projectDir(f), "a.md", BUGFIX);
		write(projectDir(f), "big.md", "x".repeat(20_000));
		const found = listTemplates(f.cwd, { PI_CODING_AGENT_DIR: f.agent });
		assert.equal(found.get("a")!.description, "Fix a bug with a failing test first");
		assert.ok(found.get("a")!.body.startsWith("Start with a task"));
		assert.equal(found.get("big")!.body.length, 8000);
	} finally { f.cleanup(); }
});

test("bad names and other files are not templates", async () => {
	const f = await startFixture({});
	try {
		for (const name of ["Upper.md", "has space.md", "under_score.md", "notes.txt", "x".repeat(33) + ".md", ".md"]) write(projectDir(f), name, "body");
		fs.mkdirSync(path.join(projectDir(f), "folder.md"));
		assert.equal(listTemplates(f.cwd, { PI_CODING_AGENT_DIR: f.agent }).size, 0);
		assert.equal(listTemplates(path.join(f.cwd, "nowhere"), { PI_CODING_AGENT_DIR: path.join(f.agent, "none") }).size, 0, "missing folders are fine");
	} finally { f.cleanup(); }
});

test("#name picks a template only when that exact file exists", async () => {
	const f = await startFixture({});
	try {
		write(projectDir(f), "bugfix.md", BUGFIX);
		const pick = (topic: string) => chooseTemplate(f.h.ctx, topic);
		assert.deepEqual(await pick("#bugfix login fails on Safari"), { topic: "login fails on Safari", template: (listTemplates(f.cwd, { PI_CODING_AGENT_DIR: f.agent }).get("bugfix")!.body) });
		assert.equal((await pick("#bugfix"))!.topic, "");
		assert.equal((await pick("  #bugfix   spaced out  "))!.topic, "spaced out");
		assert.deepEqual(await pick("#123 fix the issue"), { topic: "#123 fix the issue" });
		assert.deepEqual(await pick("#bugfixes plural"), { topic: "#bugfixes plural" });
		assert.deepEqual(await pick("fix #bugfix inside"), { topic: "fix #bugfix inside" });
		assert.deepEqual(await pick("plain text"), { topic: "plain text" });
	} finally { f.cleanup(); }
});

test("with no templates, the text is left alone and nothing is asked", async () => {
	const f = await startFixture({});
	try {
		let asked = false;
		(f.h.ctx.ui as any).select = async () => { asked = true; return undefined; };
		assert.deepEqual(await chooseTemplate(f.h.ctx, "#bugfix something"), { topic: "#bugfix something" });
		assert.deepEqual(await chooseTemplate(f.h.ctx, ""), { topic: "" });
		assert.equal(asked, false);
	} finally { f.cleanup(); }
});

test("an empty /goal offers the list when templates exist; cancelling starts nothing", async () => {
	const f = await startFixture({});
	try {
		write(projectDir(f), "bugfix.md", BUGFIX);
		write(globalDir(f), "review.md", "Review it.");
		let options: string[] = [];
		(f.h.ctx as any).hasUI = true;
		(f.h.ctx.ui as any).select = async (_title: string, items: string[]) => { options = items; return items[1]; };
		const picked = await chooseTemplate(f.h.ctx, "");
		assert.deepEqual(options, ["No template", "#bugfix — Fix a bug with a failing test first", "#review"]);
		assert.match(picked!.template!, /failing test/);
		(f.h.ctx.ui as any).select = async (_t: string, items: string[]) => items[0];
		assert.deepEqual(await chooseTemplate(f.h.ctx, ""), { topic: "" });
		(f.h.ctx.ui as any).select = async () => undefined;
		assert.equal(await chooseTemplate(f.h.ctx, ""), undefined);
		(f.h.ctx as any).hasUI = false;
		assert.deepEqual(await chooseTemplate(f.h.ctx, ""), { topic: "" }, "no list without a terminal");
		(f.h.ctx as any).hasUI = true;
		assert.deepEqual(await chooseTemplate(f.h.ctx, "some text"), { topic: "some text" }, "text given: no list");
	} finally { f.cleanup(); }
});

test("/goal #name drafts with the template, /sisyphus too, and a plain /goal is unchanged", async () => {
	const f = await startFixture({});
	try {
		write(projectDir(f), "bugfix.md", BUGFIX);
		await f.h.runCommand("goal", "#bugfix login fails");
		const withTemplate = String(f.h.userMessages.at(-1));
		assert.match(withTemplate, /login fails/);
		assert.doesNotMatch(withTemplate, /#bugfix/);
		assert.match(withTemplate, /\n\nUse this template:\nStart with a task that writes a failing test\./);
		assert.match(withTemplate, /Verify command: `npm test`/);
		clearGoalDrafting(f.h.core as any, f.h.ctx);
		await f.h.runCommand("sisyphus", "#bugfix keep going");
		assert.match(String(f.h.userMessages.at(-1)), /Use this template:/);
		clearGoalDrafting(f.h.core as any, f.h.ctx);
		await f.h.runCommand("goal", "#123 not a template");
		const plain = String(f.h.userMessages.at(-1));
		assert.doesNotMatch(plain, /Use this template/);
		assert.match(plain, /#123 not a template/);
	} finally { f.cleanup(); }
});

test("the template goes before the draft instructions, and a /goal with no templates is the same message as before", async () => {
	const f = await startFixture({ global: { instructions: { draft: "Keep it short." } } });
	try {
		await f.h.runCommand("goal", "plain");
		const before = String(f.h.userMessages.at(-1));
		clearGoalDrafting(f.h.core as any, f.h.ctx);
		write(projectDir(f), "t.md", "Template body.");
		await f.h.runCommand("goal", "#t plain");
		const after = String(f.h.userMessages.at(-1));
		assert.ok(after.indexOf("Use this template:\nTemplate body.") < after.indexOf("Additional instructions from the user:\nKeep it short."));
		assert.equal(after.replace("\n\nUse this template:\nTemplate body.", ""), before);
	} finally { f.cleanup(); }
});
