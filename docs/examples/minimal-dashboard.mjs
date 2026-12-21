// Your own module for pi-goal-x. Point the global setting `module` at this file:
//
//   { "module": "~/.pi/agent/minimal-dashboard.mjs" }
//
// Both exports are optional. See docs/customising.md.

/** Draw your own dashboard. Return an array of lines, or nothing to keep the built-in one. */
export function dashboard(model, { width, theme, expanded, fit }) {
	if (expanded) return undefined; // keep the full dashboard when the user expands it
	const done = model.taskProgress?.completed ?? 0;
	const total = model.taskProgress?.total ?? 0;
	const current = model.currentTask ? ` ▸ ${model.currentTask.title}` : "";
	const status = theme.fg(model.status.code === "running" ? "accent" : "muted", model.status.footerLabel);
	return [fit(`${status} ${done}/${total}${current}`, width)];
}

/** Hear every goal event (the same ones sent on pi.events as "pi-goal:event:v1"). */
export function onEvent(event) {
	if (event.type === "goal_completed") console.error(`goal ${event.goalId} is done`);
}
