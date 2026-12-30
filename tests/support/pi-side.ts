// The pi extension at work in a project folder, run as a process of its own by the Pi Roam tests to check that a goal
// moves between the two. Usage: node pi-side.ts <folder> create|work|look|pause <goal id> | busy <goal id>
import { createExtensionHarness } from "./extension-harness.ts";

const [cwd, action, goalId] = process.argv.slice(2) as [string, "create" | "work" | "look" | "pause" | "busy", string?];
const pi = createExtensionHarness({ cwd, sessionId: "a-pi-session", hasUI: true, ui: { select: async (_title: string, options: string[]) => options[0] } });
await pi.sessionStart();

if (action === "create") await pi.callTool("create_goal", { objective: "Write three haiku about the weather.", token_budget: 100_000 });
if (action === "work") {
	await pi.runCommand("goal-resume");
	await pi.emit("turn_start", { turnIndex: 0 });
	await pi.callTool("set_goal_tasks", { tasks: [{ id: "rain", title: "A haiku about rain" }, { id: "sun", title: "A haiku about sun" }] });
	await pi.callTool("update_goal_task", { task_id: "rain", status: "complete", evidence: "Written in pi." });
	await pi.emit("turn_end", { message: { role: "assistant", content: [], stopReason: "stop", usage: { input: 500, output: 100 } } });
}

if (action === "pause") {
	pi.core.focus.setFocus(goalId!, pi.ctx as never, "selected");
	await pi.runCommand("goal-pause");
}

// pi in the middle of a run of the goal: its kickoff is claimed and pi has not finished.
if (action === "busy") {
	pi.core.focus.setFocus(goalId!, pi.ctx as never, "selected");
	await pi.runCommand("goal-resume");
	await new Promise((done) => setTimeout(done, 50));
	await pi.emit("agent_start", {});
	await pi.emit("turn_start", { turnIndex: 0 });
}

// A new session has no focus of its own, so look at the pool.
const goal = pi.core.state.goal ?? [...pi.core.state.goalsById.values()][0];
process.stdout.write(`\nGOAL ${JSON.stringify({ goal, notices: pi.notifications })}\n`);
process.exit(0);
