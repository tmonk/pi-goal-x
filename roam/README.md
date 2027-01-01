# pi-goal-x on Pi Roam

Goals for Pi Roam: say what should be done, and the agent keeps working until it is. It runs the same goal logic as the [pi extension](../README.md).

![A goal running in Pi Roam, with its tasks and recent activity in the Goal view](https://raw.githubusercontent.com/tmonk/pi-goal-x/main/assets/roam/goal.png)

## Install

`pi-roam plugin install npm:pi-goal-x-roam`, or **Add plugin** on the Plugins page.

From a clone:

```sh
npm ci
node scripts/build-roam.mjs
pi-roam plugin install ./roam
```

What it does:

- The agent can create a goal, read it, and pause or block it (`create_goal`, `get_goal`, `update_goal`).
- The goal is shown to the model on every request and saved in `.pi/goals`, so pi can read it too.
- Completion with its audit. Verify commands run first, then an auditor in a conversation of its own reads the project with the session's file and shell tools. The auditor model, thinking level and time limit settings apply; `auditorMaxToolCalls` limits its rounds of tool calls, and `auditorProjectResources` does nothing.
- Task lists (`set_goal_tasks`, `update_goal_task`). A new task list is shown on a card and applied once you confirm it. The card can wait, also across a server restart.
- The agent keeps working until the goal stops, on the same rules as pi: the idle-turn pause, run allowance, token budget, time limit and quiet hours. Stop pauses the goal.
- Waits (with `strictExecutionContract`). The wait is a stored sleep, so it outlasts a server restart.
- A Goal chip under the message box shows the status and task count. It opens the Goal view, with the objective, tasks, last audit and recent activity. From there you can start, pause, resume, focus and clear goals, and turn the auditor on or off. The Goal view is also in the "+" menu of the side tabs.
- Drafting: **Draft it together**, **Draft in steps** (Sisyphus) and **Draft the change** work like `/goal`, `/sisyphus` and `/goal-tweak`. The agent asks what it needs on cards and creates the goal once you confirm.
- Typed commands such as `/goal-pause` work too, and are listed as you type `/`. Pause, resume, clear, unfocus and cancel act at once without asking the model, and status, list, focus and settings open the Goal view. Pausing also stops the command that is running.
- Each goal step in the chat says what it did, and a completion shows its verdict and the auditor's report in place.
- Pausing a goal that is working adds a line to the chat where it was stopped.
- ⌘K: open, pause and resume the goal, or draft or start one from what you type.

Shell hooks, sinks and your own module work from the same global settings file as in pi. An edited module is read again after Pi Roam restarts, and `dashboard` has no effect here. For a session on another machine, its shell hooks run there; its sinks and module are not used.

The blocker Oracle and the completion auditor read the same `provider` and `model` settings as in pi. A provider Roam does not know by that name means whichever of yours has the model.

Goal settings, in the Goal view, change the project's or your own settings file, the same ones pi's `/goal-settings` changes.

The session needs a folder, on any machine Pi Roam can reach, because goals are files in the project. On another machine the plugin works on a copy of the goal files and writes changes back after each step. Verify commands run on that machine. Your own settings, templates and trusted verify commands are read from it, and goals kept in a `goalsRoot` folder are copied too.

A chat is the same chat in both. Once the agent has answered, a Roam chat is in pi's `/resume` list, and it stays up to date. A pi chat (the newest fifty in the folder) appears in Roam as a session when you add or open that folder, or come back to the window. What you add on either side is on the other the next time you open it, with the goal it is on. A pi left open reads in what is added in Roam as it arrives. This needs pi on the session's machine.

An audit or Oracle check that is running stays where it is: while pi audits, the Goal chip says so, and the result shows when it ends. A goal that stopped mid-step says so and waits for Resume. A question pi is waiting on shows in the chat here, and `/goal` continues the draft behind it. While pi is in the middle of a run, in this chat or on its goal, the agent here only answers; if that pi is killed, the goal is paused here as pi would pause it.

A goal made in pi can be resumed here and taken back. Its tasks, budget, time and tokens used, and audit history go with it. Taking over a running goal keeps its wait and the runs it has used.

## Releasing

The plugin has its own version (`package.json` and `plugin.json`), changelog and `roam-vX.Y.Z` tags. `publish-roam.yml` publishes a tag to npm. It is separate from the pi extension's releases.

## Testing

From the repository root, `npm run test:roam` runs `roam/tests` on a real Pi Roam server with a scripted model. It needs Node 26.15 or newer.
