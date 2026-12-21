// Refuse to start any task whose title begins with "Deploy". The agent is told why.
//
//   { "module": "~/.pi/agent/no-deploy-tasks.mjs" }

export function beforeTaskStart(task) {
	if (task.title?.startsWith("Deploy")) return { block: "Deploys are done by hand." };
}
