/** The examples in docs/examples are loaded and run with fake goals, so the gallery cannot rot. */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as os from "node:os";
import * as path from "node:path";
import { pathToFileURL } from "node:url";
import { runDecisionHooks } from "../extensions/goal-hooks.ts";
import { parseSettingsLayer } from "../extensions/settings/schema.ts";
import { listTemplates } from "../extensions/goal-templates.ts";
import { startFixture } from "./support/extensibility-fixture.ts";

const dir = path.resolve(import.meta.dirname, "../docs/examples");
const load = (name: string) => import(pathToFileURL(path.join(dir, name)).href);
const GOAL = { id: "g1", status: { footerLabel: "running" }, taskProgress: { completed: 3, total: 10 }, usage: { tokens: 12_000, activeSeconds: 600 } };

test("the README lists every example and every example is listed", () => {
	const readme = fs.readFileSync(path.join(dir, "README.md"), "utf8");
	for (const file of fs.readdirSync(dir)) if (file !== "README.md") assert.ok(readme.includes(`(${file})`), `${file} is in the README`);
	for (const [, file] of readme.matchAll(/\]\(([\w.-]+\.(?:mjs|md))\)/g)) assert.ok(fs.existsSync(path.join(dir, file!)), `${file} exists`);
});

test("every module example loads and exports only known hooks", async () => {
	const known = new Set(["dashboard", "onEvent", "beforeComplete", "beforeTaskStart", "onAuditResult"]);
	for (const file of fs.readdirSync(dir).filter(name => name.endsWith(".mjs"))) {
		const exports = Object.keys(await load(file));
		assert.ok(exports.length > 0, file);
		for (const name of exports) assert.ok(known.has(name), `${file} exports ${name}`);
	}
});

test("minimal-dashboard draws a line and keeps the built-in one when expanded", async () => {
	const mod = await load("minimal-dashboard.mjs");
	const theme = { fg: (_c: string, text: string) => text };
	const fit = (text: string, width: number) => text.slice(0, width);
	const model = { taskProgress: { completed: 2, total: 5 }, currentTask: { title: "Write it" }, status: { code: "running", footerLabel: "running" } };
	assert.deepEqual(mod.dashboard(model, { width: 80, theme, expanded: false, fit }), ["running 2/5 ▸ Write it"]);
	assert.equal(mod.dashboard(model, { width: 80, theme, expanded: true, fit }), undefined);
});

test("slack-notify posts only for the events it knows, and only with a webhook set", async () => {
	const mod = await load("slack-notify.mjs");
	const calls: any[] = [];
	const realFetch = globalThis.fetch;
	const prior = process.env.SLACK_WEBHOOK_URL;
	globalThis.fetch = (async (url: string, init: any) => { calls.push({ url, body: JSON.parse(init.body) }); return new Response("ok"); }) as any;
	try {
		delete process.env.SLACK_WEBHOOK_URL;
		await mod.onEvent({ type: "goal_completed", goalId: "g1" });
		assert.equal(calls.length, 0);
		process.env.SLACK_WEBHOOK_URL = "https://hooks.example.com/x";
		await mod.onEvent({ type: "goal_completed", goalId: "g1" });
		await mod.onEvent({ type: "goal_paused", goalId: "g2", reason: "tired" });
		await mod.onEvent({ type: "task_complete", goalId: "g1" });
		assert.deepEqual(calls.map(call => call.body.text), ["Goal g1 is done.", "Goal g2 paused: tired"]);
		assert.equal(calls[0].url, "https://hooks.example.com/x");
	} finally { globalThis.fetch = realFetch; if (prior === undefined) delete process.env.SLACK_WEBHOOK_URL; else process.env.SLACK_WEBHOOK_URL = prior; }
});

test("tmux-status and cost-log write their files", async () => {
	const home = fs.mkdtempSync(path.join(os.tmpdir(), "goal-example-home-"));
	fs.mkdirSync(path.join(home, ".pi", "agent"), { recursive: true });
	const prior = [process.env.HOME, process.env.USERPROFILE];
	process.env.HOME = process.env.USERPROFILE = home;
	try {
		const tmux = await import(`${pathToFileURL(path.join(dir, "tmux-status.mjs")).href}?home=${Date.now()}`);
		const status = path.join(home, ".pi", "agent", "goal-status.txt");
		tmux.onEvent({ type: "task_complete" }, { goal: GOAL });
		assert.equal(fs.readFileSync(status, "utf8"), "goal: running 3/10\n");
		tmux.onEvent({ type: "goal_completed" }, { goal: undefined });
		assert.equal(fs.readFileSync(status, "utf8"), "");
		const cost = await import(`${pathToFileURL(path.join(dir, "cost-log.mjs")).href}?home=${Date.now()}`);
		cost.onEvent({ type: "task_complete", goalId: "g1", at: "2026-12-21T10:00:00.000Z" }, { goal: GOAL });
		cost.onEvent({ type: "goal_completed", goalId: "g1", at: "2026-12-21T10:30:00.000Z" }, { goal: null });
		cost.onEvent({ type: "goal_completed", goalId: "other", at: "2026-12-21T10:31:00.000Z" }, { goal: null });
		assert.equal(fs.readFileSync(path.join(home, ".pi", "agent", "goal-costs.csv"), "utf8"), "2026-12-21,g1,12000,10\n");
	} finally {
		process.env.HOME = prior[0]; if (prior[1] === undefined) delete process.env.USERPROFILE; else process.env.USERPROFILE = prior[1];
		fs.rmSync(home, { recursive: true, force: true });
	}
});

test("verify-gate blocks on a failing check, approves on a checks file, and otherwise adds a note", async () => {
	const mod = await load("verify-gate.mjs");
	const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "goal-example-gate-"));
	try {
		assert.deepEqual(mod.beforeComplete(GOAL, { cwd, verify: [{ command: "npm test", ok: false }] }), { block: "`npm test` is failing." });
		assert.deepEqual(mod.beforeComplete(GOAL, { cwd, verify: [{ command: "npm test", ok: true }] }), { note: "1 verify command(s) passed." });
		fs.writeFileSync(path.join(cwd, ".goal-checks"), "pass\n");
		assert.deepEqual(mod.beforeComplete(GOAL, { cwd, verify: [] }), { approve: "All checks pass (.goal-checks)." });
		fs.writeFileSync(path.join(cwd, ".goal-checks"), "fail\n");
		assert.deepEqual(mod.beforeComplete(GOAL, { cwd, verify: [] }), { note: "0 verify command(s) passed." });
	} finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});

test("no-deploy-tasks blocks Deploy tasks and nothing else", async () => {
	const mod = await load("no-deploy-tasks.mjs");
	assert.deepEqual(mod.beforeTaskStart({ title: "Deploy to prod" }), { block: "Deploys are done by hand." });
	assert.equal(mod.beforeTaskStart({ title: "Write the deploy script" }), undefined);
	assert.equal(mod.beforeTaskStart({}), undefined);
});

test("the decision examples work through the real hook runner and a real completion", async () => {
	const f = await startFixture({ global: { verify: [`node -e "process.exit(0)"`] } });
	try {
		const gate = path.join(dir, "verify-gate.mjs");
		f.settings("global", { module: gate, verify: [`node -e "process.exit(0)"`] });
		fs.writeFileSync(path.join(f.cwd, ".goal-checks"), "pass\n");
		const text = await f.complete();
		assert.equal(f.auditorCalls.length, 0, "approved by the checks file, no model audit");
		assert.match(text, /All checks pass \(\.goal-checks\)\./);
		assert.deepEqual(await runDecisionHooks([path.join(dir, "no-deploy-tasks.mjs")], "beforeTaskStart", { title: "Deploy it" }, {}), { block: "Deploys are done by hand.", notes: [], approve: undefined });
	} finally { f.cleanup(); }
});

test("protect-paths, changelog-required, checkpoint-refs and audit-needs-tests work in a real git folder", async () => {
	const { execFileSync } = await import("node:child_process");
	const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "goal-example-git-"));
	const git = (...args: string[]) => execFileSync("git", args, { cwd, encoding: "utf8" });
	const prior = process.cwd();
	try {
		git("init", "-q"); git("config", "user.email", "a@b.c"); git("config", "user.name", "x");
		fs.mkdirSync(path.join(cwd, "src")); fs.writeFileSync(path.join(cwd, "src", "a.js"), "1\n"); fs.writeFileSync(path.join(cwd, "CHANGELOG.md"), "# c\n");
		git("add", "."); git("commit", "-qm", "init");
		const protect = await load("protect-paths.mjs");
		const changelog = await load("changelog-required.mjs");
		const checkpoint = await load("checkpoint-refs.mjs");
		assert.equal(protect.beforeComplete(GOAL, { cwd }), undefined);
		assert.equal(changelog.beforeComplete(GOAL, { cwd }), undefined);
		fs.writeFileSync(path.join(cwd, "src", "a.js"), "2\n");
		assert.match(changelog.beforeComplete(GOAL, { cwd }).block, /CHANGELOG\.md/);
		fs.writeFileSync(path.join(cwd, "CHANGELOG.md"), "# c\n- x\n");
		assert.equal(changelog.beforeComplete(GOAL, { cwd }), undefined);
		fs.mkdirSync(path.join(cwd, ".github")); fs.writeFileSync(path.join(cwd, ".github", "ci.yml"), "x\n");
		assert.match(protect.beforeComplete(GOAL, { cwd }).block, /\.github\/ci\.yml/);
		process.chdir(cwd);
		checkpoint.onEvent({ type: "task_complete", goalId: "g9" });
		checkpoint.onEvent({ type: "goal_paused", goalId: "g9" });
		assert.equal(git("for-each-ref", "--format=%(refname)", "refs/pi-goal/").trim(), "refs/pi-goal/g9/1");
		assert.equal(git("show", "refs/pi-goal/g9/1:src/a.js"), "2\n");
		assert.equal(git("status", "--porcelain").includes("src/a.js"), true, "working tree untouched");
	} finally { process.chdir(prior); fs.rmSync(cwd, { recursive: true, force: true }); }
	const audit = await load("audit-needs-tests.mjs");
	assert.ok(audit.onAuditResult({ verdict: "approved", report: "Looks fine." }).block);
	assert.equal(audit.onAuditResult({ verdict: "approved", report: "I ran the tests." }), undefined);
	assert.equal(audit.onAuditResult({ verdict: "rejected", report: "no" }), undefined);
});

const markdownFiles = fs.readdirSync(dir).filter(name => name.endsWith(".md") && name !== "README.md");
const blocks = (text: string, lang: string) => [...text.matchAll(new RegExp("```" + lang + "\\n([\\s\\S]*?)```", "g"))].map(match => match[1]!);

test("every example is documented: a header with the settings line, and the README names its hooks", async () => {
	const readme = fs.readFileSync(path.join(dir, "README.md"), "utf8");
	for (const file of fs.readdirSync(dir).filter(name => name.endsWith(".mjs"))) {
		const source = fs.readFileSync(path.join(dir, file), "utf8");
		const header = source.split("\n").filter(line => line.startsWith("//"));
		assert.ok(header.length >= 3, `${file} explains itself in a header comment`);
		assert.ok(header.some(line => line.includes(`"module": "~/.pi/agent/${file}"`)), `${file} shows the module setting`);
		const row = readme.split("\n").find(line => line.includes(`](${file})`))!;
		for (const name of Object.keys(await load(file))) assert.ok(row.includes(`\`${name}\``), `README row for ${file} names ${name}`);
	}
});

test("every settings block in the example docs is accepted by the real settings parser", () => {
	let checked = 0;
	for (const file of markdownFiles) {
		for (const block of blocks(fs.readFileSync(path.join(dir, file), "utf8"), "json")) {
			const { diagnostics } = parseSettingsLayer(JSON.parse(block), "global", file);
			assert.deepEqual(diagnostics, [], `${file}: ${block.slice(0, 60)}`);
			checked++;
		}
	}
	assert.ok(checked >= 13, `checked ${checked} blocks`);
});

test("every module a doc names exists in this folder", () => {
	for (const file of markdownFiles) {
		for (const [, name] of fs.readFileSync(path.join(dir, file), "utf8").matchAll(/~\/\.pi\/agent\/([\w-]+\.mjs)/g)) assert.ok(fs.existsSync(path.join(dir, name!)), `${file} names ${name}`);
	}
});

test("every task template in the docs is found by the real template reader, with its description", () => {
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "goal-example-templates-"));
	try {
		const folder = path.join(root, ".pi", "goal-templates");
		fs.mkdirSync(folder, { recursive: true });
		const names: string[] = [];
		for (const file of markdownFiles) {
			const text = fs.readFileSync(path.join(dir, file), "utf8");
			for (const [, name, body] of text.matchAll(/`([a-z0-9-]+)\.md`[^\n]*\n\n```markdown\n([\s\S]*?)```/g)) { fs.writeFileSync(path.join(folder, `${name}.md`), body!); names.push(name!); }
		}
		assert.deepEqual([...new Set(names)].sort(), ["bugfix", "dependency-update", "docs-pass", "release"]);
		const found = listTemplates(root, { PI_CODING_AGENT_DIR: path.join(root, "agent") });
		for (const name of new Set(names)) {
			assert.ok(found.get(name)?.description, `${name} has a description`);
			assert.ok(found.get(name)!.body.length > 40, `${name} has a body`);
		}
	} finally { fs.rmSync(root, { recursive: true, force: true }); }
});

test("protect-paths and audit-needs-tests decide through the real hook runner", async () => {
	const cwd = fs.mkdtempSync(path.join(os.tmpdir(), "goal-example-run-"));
	try {
		const { execFileSync } = await import("node:child_process");
		execFileSync("git", ["init", "-q"], { cwd });
		fs.writeFileSync(path.join(cwd, "package-lock.json"), "{}");
		const blocked = await runDecisionHooks([path.join(dir, "protect-paths.mjs")], "beforeComplete", GOAL, { cwd });
		assert.match(blocked.block!, /package-lock\.json/);
		const audit = await runDecisionHooks([path.join(dir, "audit-needs-tests.mjs")], "onAuditResult", { verdict: "approved", report: "fine", model: "m" }, { cwd });
		assert.match(audit.block!, /tests/);
	} finally { fs.rmSync(cwd, { recursive: true, force: true }); }
});
