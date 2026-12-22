// The pi extension at work in a project folder, run as a process of its own by the Pi Roam tests to check that a goal
// moves between the two. Usage: node pi-side.ts <folder> create|work|look
import { createExtensionHarness } from "./extension-harness.ts";

const [cwd, action] = process.argv.slice(2) as [string, "create" | "work" | "look"];
const pi = createExtensionHarness({ cwd, sessionId: "a-pi-session", hasUI: true, ui: { select: async (_title: string, options: string[]) => options[0] } });
await pi.sessionStart();

if (action === "create") await pi.runCommand("goal-direct", "Write three haiku about the weather.");
if (action === "work") {
	await pi.runCommand("goal-resume");
	await pi.callTool("set_goal_tasks", { tasks: [{ id: "rain", title: "A haiku about rain" }, { id: "sun", title: "A haiku about sun" }] });
	await pi.callTool("update_goal_task", { task_id: "rain", status: "complete", evidence: "Written in pi." });
}

// A new session has no focus of its own, so look at the pool.
const goal = pi.core.state.goal ?? [...pi.core.state.goalsById.values()][0];
process.stdout.write(`\nGOAL ${JSON.stringify({ goal, notices: pi.notifications })}\n`);
process.exit(0);
