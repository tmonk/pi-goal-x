# pi-goal-x on Pi Roam

This plugin is being built and is not ready to use. It runs the same goal logic as the pi extension.

What works today:

- The agent can create a goal, read it, and pause or block it (`create_goal`, `get_goal`, `update_goal`).
- The goal is shown to the model on every request and saved in `.pi/goals`, so pi can read it too.
- The agent keeps working while its last run used a tool. Stop pauses the goal.

Not there yet: completion and its audit, `/goal` commands, drafting and question cards, tasks, waits, verify commands, hooks, sinks, settings screen and the goal panel.

The session must work in a folder on the computer the Pi Roam server runs on, because goals are files in the project. Do not use it in a session that works on another machine.

## Testing

`npm run test:roam` runs `tests/roam` on a real Pi Roam server with a scripted model. It needs Node 26.15 or newer.
