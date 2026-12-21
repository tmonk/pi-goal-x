/** beforeTaskStart: a module can refuse to start a task, or add a note. */
import test from "node:test";
import assert from "node:assert/strict";
import { startFixture } from "./support/extensibility-fixture.ts";

const tool = (f: Awaited<ReturnType<typeof startFixture>>, params: unknown) => (f.h.tools.get("update_goal_task")!.execute as any)("t1", params, undefined, undefined, f.h.ctx)
	.then((result: any) => result.content.map((part: any) => part.text).join("\n") as string);
const status = (f: Awaited<ReturnType<typeof startFixture>>, id: string) => f.h.core.state.goal!.taskList!.tasks.find(task => task.id === id)!.status;

const NO_DEPLOY = `export function beforeTaskStart(task, { goal, cwd }) {
	if (task.title.startsWith("Deploy")) return { block: "Deploys are done by hand." };
	return { note: "started " + task.id + " in " + (goal.id ? "a goal" : "?") + " " + (cwd ? "with cwd" : "") };
}`;

test("a single start is blocked, and the task stays pending", async () => {
	const f = await startFixture({ tasks: true });
	try {
		f.settings("global", { module: f.file("nd.mjs", NO_DEPLOY) });
		assert.equal(await tool(f, { task_id: "a", status: "start" }), "Task a was not started: Deploys are done by hand.");
		assert.equal(status(f, "a"), "pending");
		assert.equal(f.h.core.state.goal!.currentTaskId, undefined);
	} finally { f.cleanup(); }
});

test("a single start gets the module's note", async () => {
	const f = await startFixture({ tasks: true });
	try {
		f.settings("global", { module: f.file("nd.mjs", NO_DEPLOY) });
		const text = await tool(f, { task_id: "b", status: "start" });
		assert.match(text, /^Started b\./);
		assert.match(text, /Notes from your module: started b in a goal with cwd/);
		assert.equal(f.h.core.state.goal!.currentTaskId, "b");
	} finally { f.cleanup(); }
});

test("a batch with a blocked start is refused whole", async () => {
	const f = await startFixture({ tasks: true });
	try {
		f.settings("global", { module: f.file("nd.mjs", NO_DEPLOY) });
		const text = await tool(f, { updates: [{ task_id: "b", status: "start" }, { task_id: "a", status: "start" }] });
		assert.equal(text, "Task a was not started: Deploys are done by hand.");
		assert.equal(status(f, "b"), "pending");
	} finally { f.cleanup(); }
});

test("completing or skipping a task never calls the hook", async () => {
	const f = await startFixture({ tasks: true });
	try {
		f.settings("global", { module: f.file("nd.mjs", NO_DEPLOY) });
		assert.match(await tool(f, { task_id: "a", status: "skipped", reason: "not needed" }), /a skipped/);
		assert.match(await tool(f, { task_id: "b", status: "complete", evidence: "done" }), /b complete/);
	} finally { f.cleanup(); }
});

test("without a module, starting works as before", async () => {
	const f = await startFixture({ tasks: true });
	try {
		assert.match(await tool(f, { task_id: "a", status: "start" }), /^Started a\. /);
		assert.doesNotMatch(await tool(f, { task_id: "b", status: "start" }), /Notes from your module/);
	} finally { f.cleanup(); }
});

test("a hook that throws does not stop the task", async () => {
	const f = await startFixture({ tasks: true });
	try {
		f.settings("global", { module: f.file("t.mjs", `export function beforeTaskStart() { throw new Error("x"); }`) });
		assert.match(await tool(f, { task_id: "a", status: "start" }), /^Started a\./);
	} finally { f.cleanup(); }
});
