import assert from "node:assert/strict";
import test from "node:test";
import { goalDetailPage } from "../extensions/goal-detail.ts";
import { convertFlatTasks } from "../extensions/goal-task-tree.ts";
import type { GoalRecord } from "../extensions/goal-record.ts";

test("tasks read with get_goal keep their contract when passed back to set_goal_tasks", () => {
	const tasks = convertFlatTasks([
		{ id: "a", title: "Parent", verification_contract: "tests pass", lightweight_subtasks: true },
		{ id: "b", title: "Child", parent_id: "a", verification_contract: "output shown" },
	]);
	assert.ok(tasks.ok);
	const goal = { id: "g", taskList: { tasks: tasks.tasks } } as unknown as GoalRecord;
	const page = goalDetailPage(goal, { section: "tasks" });
	assert.ok(page.ok);
	const again = convertFlatTasks(page.content.split("\n").map(line => JSON.parse(line)));
	assert.ok(again.ok);
	assert.deepEqual(again.tasks, tasks.tasks);
});
