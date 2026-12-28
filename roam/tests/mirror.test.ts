// The copy of a remote machine's goal files. The machine here is a folder, read through Pi Roam's environment.
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { it } from "node:test";
import { BACKGROUND_CONTEXT as context } from "@earendil-works/pi-roam/v1";
import { NodeExecutionEnv } from "@earendil-works/pi-roam/v1/worker";
// @ts-ignore
import * as built from "../dist/core.js";
import { Machine } from "../src/machine.ts";
import { Mirror } from "../src/mirror.ts";

const put = async (root: string, path: string, text: string) => {
	await mkdir(dirname(join(root, path)), { recursive: true });
	await writeFile(join(root, path), text);
};
const get = (root: string, path: string) => readFile(join(root, path), "utf8");

it("copies goal files both ways, and leaves a file the machine changed meanwhile", async () => {
	const machine = await mkdtemp(join(tmpdir(), "machine-"));
	const copy = await mkdtemp(join(tmpdir(), "copy-"));
	try {
		const mirror = new Mirror(new NodeExecutionEnv({ cwd: machine }), machine, copy);
		await put(machine, ".pi/goals/a.md", "one");
		await put(machine, ".pi/goals/gone.md", "old");
		await put(machine, ".pi/pi-goal-x-settings.json", "{}");
		await mirror.pull(context);
		assert.equal(await get(copy, ".pi/goals/a.md"), "one");
		assert.equal(await get(copy, ".pi/pi-goal-x-settings.json"), "{}");

		await put(machine, ".pi/.goals-pool-snapshot.json", "cached");
		await put(copy, ".pi/goals/a.md", "two");
		await put(copy, ".pi/goals/archived/done.md", "done");
		await rm(join(copy, ".pi/goals/gone.md"));
		assert.deepEqual(await mirror.push(context), []);
		assert.equal(await get(machine, ".pi/goals/a.md"), "two");
		await assert.rejects(get(machine, ".pi/.goals-pool-snapshot.json"), "pi reads the goals again");
		assert.equal(await get(machine, ".pi/goals/archived/done.md"), "done");
		await assert.rejects(get(machine, ".pi/goals/gone.md"));

		// Someone on the machine edits the goal while the copy is changing it.
		await put(machine, ".pi/goals/a.md", "theirs, longer");
		await put(copy, ".pi/goals/a.md", "mine");
		assert.deepEqual(await mirror.push(context), [".pi/goals/a.md"]);
		assert.equal(await get(machine, ".pi/goals/a.md"), "theirs, longer");
		await mirror.pull(context);
		assert.equal(await get(copy, ".pi/goals/a.md"), "theirs, longer");
	} finally {
		await rm(machine, { recursive: true, force: true });
		await rm(copy, { recursive: true, force: true });
	}
});

it("does not bring back what was deleted on the machine while no worker was running", async () => {
	const machine = await mkdtemp(join(tmpdir(), "machine-"));
	const copy = await mkdtemp(join(tmpdir(), "copy-"));
	try {
		const env = new NodeExecutionEnv({ cwd: machine });
		await put(machine, ".pi/goals/a.md", "one");
		await new Mirror(env, machine, copy).pull(context);
		await rm(join(machine, ".pi/goals/a.md"));
		// The next worker finds the copy the last one left.
		const next = new Mirror(env, machine, copy);
		await next.pull(context);
		await next.push(context);
		await assert.rejects(get(machine, ".pi/goals/a.md"));
	} finally {
		await rm(machine, { recursive: true, force: true });
		await rm(copy, { recursive: true, force: true });
	}
});

const { isVerifyCommandTrusted, loadGoalSettings, trustVerifyCommand } = built as typeof import("../src/core.ts");

it("reads a machine's own settings, trusted commands and goals root", async () => {
	const root = await mkdtemp(join(tmpdir(), "machine-"));
	const folder = join(root, "project");
	const agent = join(root, "agent");
	const before = process.env.PI_CODING_AGENT_DIR;
	process.env.PI_CODING_AGENT_DIR = agent;
	try {
		await put(agent, "pi-goal-x-settings.json", JSON.stringify({ maxAutonomousRuns: 7, goalsRoot: join(root, "elsewhere") }));
		await put(root, "elsewhere/a.md", "one");
		await mkdir(folder, { recursive: true });
		const env = new NodeExecutionEnv({ cwd: folder });
		const machine = await Machine.open(env, folder, join(root, "copy"), context);
		await machine.pull(env, context);
		assert.equal(loadGoalSettings(machine.dir).maxAutonomousRuns, 7);
		assert.equal(await get(`${machine.dir}-goals`, "elsewhere/a.md"), "one");

		// Trusted here counts for pi on the machine too, under the folder's own path.
		trustVerifyCommand(machine.dir, "Verify command: `npm test`");
		await put(`${machine.dir}-goals`, "elsewhere/a.md", "two");
		assert.deepEqual(await machine.push(context), []);
		assert.equal(await get(root, "elsewhere/a.md"), "two");
		assert.equal(isVerifyCommandTrusted(folder, "npm test"), true);
	} finally {
		if (before === undefined) delete process.env.PI_CODING_AGENT_DIR;
		else process.env.PI_CODING_AGENT_DIR = before;
		for (const path of [root, join(root, "copy")]) await rm(path, { recursive: true, force: true });
	}
});
