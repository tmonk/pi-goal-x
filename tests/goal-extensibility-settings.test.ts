/** Parsing, scope rules and resolution of module lists, hooks, verify, profiles, schedule and sinks. */
import test from "node:test";
import assert from "node:assert/strict";
import * as fs from "node:fs";
import * as path from "node:path";
import { parseSettingsLayer } from "../extensions/settings/schema.ts";
import { invalidateGoalSettingsCache } from "../extensions/settings/files.ts";
import { loadSettingsSnapshot } from "../extensions/settings/resolve.ts";
import { tempDir } from "./support/fs.ts";

const parse = (raw: unknown, scope: "global" | "project" = "global") => parseSettingsLayer(raw, scope, "(test)");
const problems = (raw: unknown, scope: "global" | "project" = "global") => parse(raw, scope).diagnostics.map(d => d.settingPath);

test("module: a path or a list of up to 8", () => {
	assert.equal(parse({ module: "a.mjs" }).layer.module, "a.mjs");
	assert.deepEqual(parse({ module: [" a.mjs ", "b.mjs"] }).layer.module, ["a.mjs", "b.mjs"]);
	assert.deepEqual(problems({ module: [] }), ["module"]);
	assert.deepEqual(problems({ module: ["a", 5] }), ["module"]);
	assert.deepEqual(problems({ module: Array.from({ length: 9 }, (_, i) => `m${i}.mjs`) }), ["module"]);
	assert.equal(parse({ module: Array.from({ length: 8 }, (_, i) => `m${i}.mjs`) }).diagnostics.length, 0);
});

test("hooks: known event names with a command; an unknown name is a warning", () => {
	const ok = parse({ hooks: { goal_completed: " notify-send done ", goal_paused: "x.sh" } });
	assert.deepEqual(ok.layer.hooks, { goal_completed: "notify-send done", goal_paused: "x.sh" });
	const mixed = parse({ hooks: { goal_completed: "a", goal_exploded: "b", task_complete: "" } });
	assert.deepEqual(mixed.layer.hooks, { goal_completed: "a" });
	assert.deepEqual(mixed.diagnostics.map(d => [d.code, d.settingPath]), [["unknown_key", "hooks.goal_exploded"], ["invalid_value", "hooks.task_complete"]]);
	assert.deepEqual(problems({ hooks: ["x"] }), ["hooks"]);
});

test("verify: 1 to 10 one-line commands", () => {
	assert.deepEqual(parse({ verify: ["npm test", " npm run lint "] }).layer.verify, ["npm test", "npm run lint"]);
	for (const bad of [[], "npm test", ["a\nb"], [""], ["x".repeat(501)], Array.from({ length: 11 }, () => "x"), [3]]) assert.deepEqual(problems({ verify: bad }), ["verify"], JSON.stringify(bad).slice(0, 30));
	assert.equal(parse({ verify: ["npm test"] }, "project").diagnostics.length, 0, "a project may set verify");
});

test("schedule: quiet hours and a budget percent", () => {
	assert.deepEqual(parse({ schedule: { quietHours: "22:00-07:00", pauseAtBudgetPercent: 90 } }).layer.schedule, { quietHours: "22:00-07:00", pauseAtBudgetPercent: 90 });
	for (const quietHours of ["22:00", "25:00-07:00", "22:00-07:60", "07:00-07:00", 5, "22:00–07:00"]) assert.deepEqual(problems({ schedule: { quietHours } }), ["schedule.quietHours"], String(quietHours));
	for (const pauseAtBudgetPercent of [0, 100, 1.5, "90", -1]) assert.deepEqual(problems({ schedule: { pauseAtBudgetPercent } }), ["schedule.pauseAtBudgetPercent"], String(pauseAtBudgetPercent));
	assert.deepEqual(problems({ schedule: { maxRunsPerDay: 3 } }), ["schedule.maxRunsPerDay"]);
	assert.equal(parse({ schedule: { pauseAtBudgetPercent: 99 } }, "project").diagnostics.length, 0);
});

test("sinks: paths and an http(s) webhook, global only", () => {
	const sinks = { jsonl: "~/goal-log.jsonl", webhook: "https://hooks.example.com/goal", markdown: "~/notes/goals" };
	assert.deepEqual(parse({ sinks }).layer.sinks, sinks);
	assert.deepEqual(problems({ sinks: { webhook: "ftp://x" } }), ["sinks.webhook"]);
	assert.deepEqual(problems({ sinks: { webhook: "hooks.example.com" } }), ["sinks.webhook"]);
	assert.deepEqual(problems({ sinks: { file: "x" } }), ["sinks.file"]);
});

test("project files cannot set what runs code or sends data", () => {
	for (const raw of [{ module: "x.mjs" }, { hooks: { goal_completed: "x" } }, { sinks: { jsonl: "x" } }]) {
		const result = parse({ ...raw, maxIdleTurns: 2 }, "project");
		assert.equal(result.layer.maxIdleTurns, 2, "other keys still apply");
		assert.equal(Object.keys(result.layer).length, 1);
		assert.match(result.diagnostics[0]!.message, /only read from the global settings file/);
	}
});

test("profiles: names, allowed keys, nested diagnostics", () => {
	const result = parse({ profiles: {
		strict: { model: "claude-opus-5-5", thinkingLevel: "high", verify: ["npm test"], schedule: { quietHours: "22:00-07:00" } },
		quick: { model: "claude-haiku-5-5", maxGoalMinutes: 30, module: "x.mjs", hooks: { goal_paused: "x" }, locale: "fr", texts: { a: "b" }, profiles: {} },
	}, profile: "quick" });
	assert.equal(result.layer.profile, "quick");
	assert.deepEqual(Object.keys(result.layer.profiles!.quick!).sort(), ["maxGoalMinutes", "model"]);
	assert.deepEqual(result.layer.profiles!.strict!.verify, ["npm test"]);
	assert.deepEqual(result.diagnostics.map(d => d.settingPath).sort(), ["profiles.quick.hooks", "profiles.quick.locale", "profiles.quick.module", "profiles.quick.profiles", "profiles.quick.texts"]);
	assert.deepEqual(problems({ profiles: { Bad_Name: {} } }), ["profiles.Bad_Name"]);
	assert.deepEqual(problems({ profiles: { a: { maxGoalMinutes: "many" } } }), ["profiles.a.maxGoalMinutes"]);
	assert.equal(parse({ profiles: { a: 5 } }).diagnostics[0]?.code, "not_object");
	assert.deepEqual(problems({ profiles: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`p${i}`, {}])) }), ["profiles"]);
	assert.deepEqual(problems({ profiles: [] }), ["profiles"]);
	assert.deepEqual(problems({ profile: 7 }), ["profile"]);
});

test("a project profile cannot carry code either", () => {
	const result = parse({ profiles: { x: { verify: ["npm test"], module: "evil.mjs" } } }, "project");
	assert.deepEqual(result.layer.profiles!.x, { verify: ["npm test"] });
	assert.ok(result.diagnostics.length > 0);
});

function folders(global: unknown, project: unknown) {
	const root = fs.realpathSync(tempDir("goal-ext-settings-"));
	const agent = path.join(root, "agent");
	const cwd = path.join(root, "proj");
	fs.mkdirSync(agent, { recursive: true });
	fs.mkdirSync(path.join(cwd, ".pi"), { recursive: true });
	if (global) fs.writeFileSync(path.join(agent, "pi-goal-x-settings.json"), JSON.stringify(global));
	if (project) fs.writeFileSync(path.join(cwd, ".pi", "pi-goal-x-settings.json"), JSON.stringify(project));
	invalidateGoalSettingsCache();
	return { cwd, env: { PI_CODING_AGENT_DIR: agent } as NodeJS.ProcessEnv, done: () => { invalidateGoalSettingsCache(); fs.rmSync(root, { recursive: true, force: true }); } };
}

test("resolution: environment > profile > project > global > default, with the source", () => {
	const f = folders(
		{ maxGoalMinutes: 10, maxIdleTurns: 7, model: "g", profiles: { quick: { maxGoalMinutes: 30, model: "quick-model" } }, profile: "quick" },
		{ maxGoalMinutes: 20, maxIdleTurns: 9, objectiveMaxChars: 50 });
	try {
		const snap = loadSettingsSnapshot(f.cwd, { ...f.env, PI_GOAL_OBJECTIVE_MAX_CHARS: "99" });
		assert.equal(snap.value.maxGoalMinutes, 30);
		assert.equal(snap.provenance.get("maxGoalMinutes")?.source, "profile");
		assert.equal(snap.value.model, "quick-model");
		assert.equal(snap.value.maxIdleTurns, 9, "not in the profile: the project wins");
		assert.equal(snap.provenance.get("maxIdleTurns")?.source, "project");
		assert.equal(snap.value.objectiveMaxChars, 99, "the environment wins over everything");
		assert.equal(snap.provenance.get("objectiveMaxChars")?.source, "environment");
		assert.equal(snap.value.profile, "quick");
		assert.equal(snap.provenance.get("profile")?.source, "global");
	} finally { f.done(); }
});

test("resolution: the project's profile and name beat the global ones", () => {
	const f = folders(
		{ profiles: { quick: { maxGoalMinutes: 1 }, strict: { maxGoalMinutes: 2 } }, profile: "strict" },
		{ profiles: { quick: { maxGoalMinutes: 3 } }, profile: "quick" });
	try {
		const snap = loadSettingsSnapshot(f.cwd, f.env);
		assert.equal(snap.value.maxGoalMinutes, 3, "the project's own copy of quick, not merged with the global one");
		assert.equal(snap.provenance.get("profile")?.source, "project");
	} finally { f.done(); }
});

test("resolution: an unknown profile name applies nothing; no profile means no profile source", () => {
	const f = folders({ profiles: { quick: { maxGoalMinutes: 5 } }, profile: "nope", maxGoalMinutes: 9 }, undefined);
	try {
		const snap = loadSettingsSnapshot(f.cwd, f.env);
		assert.equal(snap.value.maxGoalMinutes, 9);
		for (const entry of snap.provenance.values()) assert.notEqual(entry.source, "profile");
	} finally { f.done(); }
});

test("resolution: verify comes whole from one layer, hooks, sinks and schedule resolve per leaf", () => {
	const f = folders(
		{ verify: ["a", "b"], hooks: { goal_paused: "x" }, sinks: { jsonl: "log" }, schedule: { quietHours: "22:00-07:00", pauseAtBudgetPercent: 80 }, module: ["m1.mjs", "m2.mjs"] },
		{ verify: ["c"], schedule: { pauseAtBudgetPercent: 90 } });
	try {
		const { value, provenance } = loadSettingsSnapshot(f.cwd, f.env);
		assert.deepEqual(value.verify, ["c"]);
		assert.equal(provenance.get("verify")?.source, "project");
		assert.deepEqual(value.schedule, { quietHours: "22:00-07:00", pauseAtBudgetPercent: 90 });
		assert.equal(provenance.get("schedule.quietHours")?.source, "global");
		assert.deepEqual(value.hooks, { goal_paused: "x" });
		assert.deepEqual(value.sinks, { jsonl: "log" });
		assert.deepEqual(value.module, ["m1.mjs", "m2.mjs"]);
	} finally { f.done(); }
});

test("a loaded snapshot is the caller's own copy", () => {
	const f = folders({ verify: ["a"], hooks: { goal_paused: "x" }, schedule: { quietHours: "22:00-07:00" }, module: ["m.mjs"] }, undefined);
	try {
		const first = loadSettingsSnapshot(f.cwd, f.env).value;
		first.verify!.push("changed"); first.hooks!.goal_paused = "changed"; first.schedule!.quietHours = "changed"; (first.module as string[]).push("changed");
		const second = loadSettingsSnapshot(f.cwd, f.env).value;
		assert.deepEqual([second.verify, second.hooks, second.schedule, second.module], [["a"], { goal_paused: "x" }, { quietHours: "22:00-07:00" }, ["m.mjs"]]);
	} finally { f.done(); }
});

test("with none of the new settings set, the resolved settings carry none of the new keys", () => {
	const f = folders({ maxIdleTurns: 3 }, undefined);
	try {
		const value = loadSettingsSnapshot(f.cwd, f.env).value as Record<string, unknown>;
		for (const key of ["verify", "hooks", "sinks", "schedule", "profile", "profiles", "module"]) assert.equal(key in value, false, key);
	} finally { f.done(); }
});

test("the JSON schema matches the parser for hooks and profiles", async () => {
	const schema = JSON.parse(fs.readFileSync(new URL("../docs/settings.schema.json", import.meta.url), "utf8"));
	const { LEDGER_EVENT_TYPES } = await import("../extensions/goal-ledger-validate.ts");
	const { PROFILE_KEYS } = await import("../extensions/settings/extras.ts");
	assert.deepEqual(Object.keys(schema.properties.hooks.properties).sort(), [...LEDGER_EVENT_TYPES].sort());
	assert.deepEqual(Object.keys(schema.properties.profiles.additionalProperties.properties).sort(), [...PROFILE_KEYS].sort());
	for (const key of PROFILE_KEYS) assert.ok(schema.properties[key], `${key} is a top-level setting the profile can point at`);
});
