/** Switching profiles, the profile and verify rows in /goal-settings, and the /goal-status lines. */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { loadGoalSettings, loadSettingsSnapshot } from "../extensions/settings/resolve.ts";
import { settingsVerify } from "../extensions/goal-verify-command.ts";
import { extensibilityStatusLines } from "../extensions/goal-extensibility-status.ts";
import { startFixture, type Fixture } from "./support/extensibility-fixture.ts";

const PROFILES = { strict: { model: "claude-opus-5-5", thinkingLevel: "high", verify: ["npm test"] }, quick: { model: "claude-haiku-5-5", maxGoalMinutes: 30 } };
const readJson = (file: string) => JSON.parse(fs.readFileSync(file, "utf8"));
const globalFile = (f: Fixture) => path.join(f.agent, "pi-goal-x-settings.json");
const projectFile = (f: Fixture) => path.join(f.cwd, ".pi", "pi-goal-x-settings.json");

test("/goal-settings profile <name> switches in the file that defines the profile", async () => {
	const f = await startFixture({ global: { profiles: PROFILES, maxIdleTurns: 5 } });
	try {
		await f.h.runCommand("goal-settings", "profile strict");
		assert.equal(readJson(globalFile(f)).profile, "strict");
		assert.deepEqual(readJson(globalFile(f)).profiles, PROFILES, "the profiles are kept");
		assert.equal(readJson(globalFile(f)).maxIdleTurns, 5);
		assert.equal(loadGoalSettings(f.cwd).model, "claude-opus-5-5");
		assert.ok(f.h.notifications.includes("Profile: strict"));
		await f.h.runCommand("goal-settings", "profile quick");
		assert.equal(loadGoalSettings(f.cwd).model, "claude-haiku-5-5");
		assert.equal(loadGoalSettings(f.cwd).maxGoalMinutes, 30);
		assert.equal(loadGoalSettings(f.cwd).thinkingLevel, undefined, "the old profile's values are gone");
	} finally { f.cleanup(); }
});

test("a profile defined in the project is switched in the project file", async () => {
	const f = await startFixture({ global: { profiles: { strict: { maxGoalMinutes: 1 } } }, project: { profiles: { local: { maxGoalMinutes: 7 } } } });
	try {
		await f.h.runCommand("goal-settings", "profile local");
		assert.equal(readJson(projectFile(f)).profile, "local");
		assert.equal(readJson(globalFile(f)).profile, undefined);
		assert.equal(loadGoalSettings(f.cwd).maxGoalMinutes, 7);
	} finally { f.cleanup(); }
});

test("switching to a global profile clears a project profile that would win", async () => {
	const f = await startFixture({ global: { profiles: { strict: { maxGoalMinutes: 1 } } }, project: { profile: "local", profiles: { local: { maxGoalMinutes: 7 } } } });
	try {
		await f.h.runCommand("goal-settings", "profile strict");
		assert.equal(readJson(projectFile(f)).profile, undefined);
		assert.equal(readJson(projectFile(f)).profiles.local.maxGoalMinutes, 7, "the project's profiles stay");
		assert.equal(loadGoalSettings(f.cwd).maxGoalMinutes, 1);
	} finally { f.cleanup(); }
});

test("an unknown profile name changes nothing and lists the names", async () => {
	const f = await startFixture({ global: { profiles: PROFILES } });
	try {
		const before = fs.readFileSync(globalFile(f), "utf8");
		await f.h.runCommand("goal-settings", "profile nope");
		assert.equal(fs.readFileSync(globalFile(f), "utf8"), before);
		assert.ok(f.h.notifications.some(n => /No profile named nope\. Profiles: strict, quick/.test(n)));
	} finally { f.cleanup(); }
});

/** Answer the menus in order: each step picks an item (by test), and when the steps run out the menu is closed with Done. */
function script(f: Fixture, steps: Array<(title: string, items: string[]) => string | undefined>) {
	const seen: Array<{ title: string; items: string[] }> = [];
	(f.h.ctx as any).hasUI = true;
	(f.h.ctx.ui as any).select = async (title: string, items: string[]) => {
		seen.push({ title, items });
		const step = steps.shift();
		return step ? step(title, items) : items.includes("Done") ? "Done" : undefined;
	};
	return seen;
}

test("the settings menu has a profile row with the names and (none), and saving keeps the profiles", async () => {
	const f = await startFixture({ global: { profiles: PROFILES, profile: "quick" } });
	try {
		const seen = script(f, [
			(_t, items) => items.find(item => item.startsWith("Saving for:")), // project -> global
			(_t, items) => items.find(item => item.includes("profile:")),
			(_t, items) => items.find(item => item.includes("strict")),
		]);
		await f.h.runCommand("goal-settings", "");
		assert.ok(seen[1]!.items.some(item => /profile: quick/.test(item)), "the row shows the active profile");
		assert.ok(seen[2]!.items.some(item => item.includes("(none)")) && seen[2]!.items.some(item => item.includes("quick")), "the choices");
		assert.equal(readJson(globalFile(f)).profile, "strict");
		assert.deepEqual(readJson(globalFile(f)).profiles, PROFILES);
	} finally { f.cleanup(); }
});

test("the settings menu shows no profile row when there are no profiles", async () => {
	const f = await startFixture({ global: { maxIdleTurns: 3 } });
	try {
		const seen = script(f, []);
		await f.h.runCommand("goal-settings", "");
		assert.ok(seen[0]!.items.length > 5);
		assert.ok(!seen[0]!.items.some(item => /profile:|verify commands:/.test(item)));
	} finally { f.cleanup(); }
});

test("the verify row trusts a project list on request", async () => {
	const f = await startFixture({ project: { verify: ["npm test", "npm run lint"] } });
	try {
		assert.equal(settingsVerify(f.cwd)!.trusted, false);
		const seen = script(f, [
			(_t, items) => items.find(item => item.includes("verify commands:")),
			(_t, items) => items.find(item => /Trust these commands/.test(item)),
		]);
		await f.h.runCommand("goal-settings", "");
		assert.match(seen[1]!.title, /verify commands from the project settings \(not trusted\)\nnpm test\nnpm run lint/);
		assert.deepEqual(settingsVerify(f.cwd), { commands: ["npm test", "npm run lint"], from: "project", trusted: true });
		assert.ok(f.h.notifications.some(n => /Trusted the verify commands in the project settings: npm test, npm run lint/.test(n)));
	} finally { f.cleanup(); }
});

test("verify trust follows where the list came from, including through a profile", async () => {
	const f = await startFixture({ global: { verify: ["a"] } });
	try {
		assert.deepEqual(settingsVerify(f.cwd), { commands: ["a"], from: "global", trusted: true }, "a global list is always trusted");
		f.settings("project", { verify: ["b"] });
		assert.deepEqual(settingsVerify(f.cwd), { commands: ["b"], from: "project", trusted: false });
		f.settings("global", { verify: ["a"], profiles: { p: { verify: ["from-global-profile"] } }, profile: "p" });
		f.settings("project", {});
		assert.deepEqual(settingsVerify(f.cwd), { commands: ["from-global-profile"], from: "global", trusted: true }, "a global profile's list is trusted");
		f.settings("project", { profiles: { p: { verify: ["from-project-profile"] } }, profile: "p" });
		assert.deepEqual(settingsVerify(f.cwd), { commands: ["from-project-profile"], from: "project", trusted: false });
		f.settings("global", {}); f.settings("project", {});
		assert.equal(settingsVerify(f.cwd), undefined);
	} finally { f.cleanup(); }
});

test("a profile's own verify list overrides the project's, and settings changes are picked up", async () => {
	const f = await startFixture({ global: { profiles: PROFILES }, project: { verify: ["project-check"] } });
	try {
		assert.deepEqual(loadGoalSettings(f.cwd).verify, ["project-check"]);
		await f.h.runCommand("goal-settings", "profile strict");
		assert.deepEqual(loadGoalSettings(f.cwd).verify, ["npm test"]);
		assert.equal(loadSettingsSnapshot(f.cwd).provenance.get("verify")?.source, "profile");
	} finally { f.cleanup(); }
});

test("/goal-status verbose lists the profile, verify, schedule, hooks and sinks, and nothing when none is set", async () => {
	const f = await startFixture({});
	try {
		assert.deepEqual(await extensibilityStatusLines(f.cwd), []);
		f.settings("global", { profiles: PROFILES, profile: "quick", verify: ["npm test"], schedule: { quietHours: "22:00-07:00" }, hooks: { goal_completed: "true" }, sinks: { jsonl: "x.jsonl" } });
		f.settings("project", { schedule: { pauseAtBudgetPercent: 90 } });
		const lines = (await extensibilityStatusLines(f.cwd)).join("\n");
		assert.match(lines, /profile: quick \(global\); strict, quick/);
		assert.match(lines, /verify: npm test \(global settings, trusted\)/);
		assert.match(lines, /schedule: quietHours 22:00-07:00 \(global\), pauseAtBudgetPercent 90 \(project\)/);
		assert.match(lines, /hooks: goal_completed/);
		assert.match(lines, /sinks: jsonl/);
		await f.h.runCommand("goal-status", "verbose");
		assert.ok(f.h.notifications.some(n => /profile: quick \(global\)/.test(n) && /verify: npm test/.test(n)));
	} finally { f.cleanup(); }
});
