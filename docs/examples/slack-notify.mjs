// Post to a Slack incoming webhook when a goal finishes or stops.
//
//   { "module": "~/.pi/agent/slack-notify.mjs" }
//
// Put the webhook address in the environment: export SLACK_WEBHOOK_URL=https://hooks.slack.com/services/...

const MESSAGES = {
	goal_completed: id => `Goal ${id} is done.`,
	goal_paused: (id, event) => `Goal ${id} paused: ${event.reason}`,
	goal_blocked: (id, event) => `Goal ${id} is blocked: ${event.reason}`,
};

export async function onEvent(event) {
	const url = process.env.SLACK_WEBHOOK_URL;
	const text = MESSAGES[event.type]?.(event.goalId, event);
	if (!url || !text) return;
	await fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ text }) });
}
