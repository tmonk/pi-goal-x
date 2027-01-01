<div align="center">
  <img src="pi-goal-x.png" alt="pi-goal-x logo" width="560">
</div>

<div align="center">
  <a href="https://pi.dev/packages?type=extension" target="_blank" rel="noopener noreferrer">
    <picture>
      <source media="(prefers-color-scheme: dark)" srcset="assets/badge-dark.svg">
      <img src="assets/badge-light.svg" alt="TOP 0.2% of Pi coding agent extensions: #5 of 3,477 by downloads · Oct 27, 2026 (best recorded rank)" width="480">
    </picture>
  </a>
</div>

# pi-goal-x

Adds `/goal` functionality to [pi](https://pi.dev), and to Pi Roam through the [pi-goal-x-roam](#pi-goal-x-on-pi-roam) plugin. The agent helps you define a goal and plan, continues working on it automatically, and submits the result to an optional independent completion auditor.

The extension saves goal objectives, tasks, and progress across sessions. You can pause, resume, revise, or switch goals as your work changes.

## Install

| Where you work | Package | Install |
| --- | --- | --- |
| pi | [`pi-goal-x`](https://www.npmjs.com/package/pi-goal-x) | `pi install npm:pi-goal-x` |
| Pi Roam | [`pi-goal-x-roam`](https://www.npmjs.com/package/pi-goal-x-roam) | `pi-roam plugin install npm:pi-goal-x-roam` |

## pi-goal-x on Pi Roam

`pi-goal-x-roam` is the Pi Roam plugin. It runs the same goal logic as the pi extension, in Roam's own interface, on desktop and phone.

![A goal running in Pi Roam, with its tasks and recent activity in the Goal view](assets/roam/goal.png)

- A Goal chip under the message box shows status and progress, and opens the Goal view.
- Draft a goal with the agent, or type `/goal` as you would in pi. The agent keeps working until it is done, and the completion auditor checks it.
- Your chats and goals are the same in pi and Roam. Start in one and carry on in the other, with nothing to move by hand.
- It also works in sessions on other machines.

You need Pi Roam 1.11.0 or newer. You can also install it with **Add plugin** on Roam's Plugins page; it appears there as `pi-goal-x`. The [plugin README](roam/README.md) has the details. The rest of this page describes the pi extension.

## Create a goal

```text
/goal Add CSV export to the reports page, with documentation and tests.
```

The agent discusses the goal with you, asks focused questions where needed, and proposes an objective, task plan, and completion requirements. You review the proposal and choose whether to use the completion auditor. Once you confirm, the agent starts working and continues automatically while the goal is active.

You can specify completion requirements, such as passing the test suite or producing a report with every required section. The agent tracks tasks and subtasks, records evidence, and works toward those requirements. If it gets blocked and needs your input, you can resolve the issue and resume.

If you already have a complete objective, use `/goal-direct <objective>` to create the goal and start immediately without drafting.

## Goal types

| Type | Behaviour | Example uses |
| --- | --- | --- |
| **Regular** — `/goal` | An outcome to achieve, with the agent choosing and adapting the plan. | Features, debugging, research, and documentation. |
| **Sisyphus** — `/sisyphus` | An ordered plan that the agent follows one step at a time. | Migrations, staged refactors, and release procedures. |

For an ordered goal, you can provide the steps or define them with the agent:

```text
/sisyphus Migrate authentication in this order:
1. Add the new token validator.
2. Update login and session refresh to use it.
3. Remove the old validator.
4. Run the authentication tests.
```

Use `/sisyphus-direct <objective>` to start an ordered goal without drafting.

## Tasks and subtasks

The agent can divide a goal into tasks and subtasks, each describing part of the work required to complete it. During guided goal creation, you review the proposed plan before work begins.

For example, a CSV export goal could have this task plan:

```text
Add CSV export to reports
├─ Review the report data and active filters
├─ Implement CSV export
│  ├─ Generate the CSV from filtered results
│  └─ Add a download button
├─ Test the export
└─ Document how to use it
```

As work progresses, the agent marks the current task, records completed work, and explains any skipped tasks. The dashboard shows what is done and what remains, including progress within subtasks. Task progress is saved when you pause and remains available in later sessions.

Tasks can also have their own completion requirements—for example, “The download contains only rows matching the active filters.” The agent records evidence against those requirements, and the completion auditor uses that evidence when reviewing the overall result.

Use `/goal-tweak <change>` to discuss revisions to the goal and its plan. Task tracking, completion requirements, and subtask depth are configurable in `/goal-settings`.

## Completion auditor

When enabled, a separate agent reviews the work before the goal is accepted as complete. It checks the objective, tasks, recorded evidence, completion requirements, and workspace.

If the auditor approves, the goal is archived as complete. If it identifies unmet requirements, the goal remains open with feedback describing the work still needed. You can choose the auditor model in `/goal-settings` and toggle auditing for the focused goal with `Ctrl+Shift+A`.

## Progress and goal controls

The dashboard above the editor shows the goal's status, task progress, current task, elapsed time, and token usage. Press `Ctrl+Shift+T` to expand it for the full task tree, completion requirements, evidence, and recent activity. Audit progress and results appear there too.

A project can have several open goals, with one focused goal per session. Switch with `/goal-focus`, pause with `/goal-pause`, or use `/goal-tweak` to discuss changes to the current goal. Pressing `Esc` during active work also pauses the goal; in the expanded dashboard, it collapses the view.

## Commands

| Command | What it does |
| --- | --- |
| `/goal [idea]` | Discuss, plan, and confirm a regular goal. |
| `/sisyphus [idea]` | Discuss, plan, and confirm an ordered goal. |
| `/goal-direct <objective>` | Create and start a regular goal immediately. |
| `/sisyphus-direct <objective>` | Create and start an ordered goal immediately. |
| `/goal-list` | List open goals. |
| `/goal-status` | Show the focused goal and its progress. |
| `/goal-focus` | Choose an open goal to work on. |
| `/goal-unfocus` | Leave the current goal open without focusing on it. |
| `/goal-tweak <change>` | Revise the current goal with the agent. |
| `/goal-pause` | Pause work on the focused goal. |
| `/goal-resume [text]` | Resume a paused or blocked goal. Any text is sent to the agent. |
| `/goal-clear` | Archive the focused goal after confirmation. |
| `/goal-cancel` | Cancel an unconfirmed draft. |
| `/goal-settings` | Configure goal behaviour and the auditor. |

For troubleshooting, use `/goal-status verbose` for more detail, `/goal-status health` or `/goal-recovery` to check for problems, and `/goal-refresh` to reload saved goals and settings after external changes. `/goal-recovery repair` offers repairs after confirmation.

## Settings

Open `/goal-settings`, or **Goal settings** in Pi Roam's Goal view. You can save a setting for this project or for all projects, or remove it to use the inherited value. The screen shows the everyday settings; **Show advanced settings** shows the rest.

| Setting (name in the file) | What it controls |
| --- | --- |
| **Planning** | |
| Draft style (`draftStyle`) | `ask` asks questions first (default); `propose` drafts at once. |
| Task lists (`disableTasks: true` turns them off) | Plan a goal as a list of tasks. |
| Subtask levels (`subtaskDepth`), advanced | How many levels of subtasks the agent can create. |
| Longest objective (`objectiveMaxChars`), advanced | Cap on the objective's length. No limit by default. |
| **Completion check** | |
| Completion auditor (`disabled: true` turns it off) | A second agent checks the work before a goal is complete. |
| Auditor model and thinking level (`provider`, `model`, `thinkingLevel`) | Which model does the check. |
| Completion requirements (`disableContracts: true` turns them off) | What must be true, with evidence, before a goal or task is done. |
| Audit limits (`auditorTimeoutMinutes`, `auditorMaxToolCalls`), advanced | Stop an audit that runs too long. |
| **When to pause** | |
| Pause after idle turns (`maxIdleTurns`) | Automatic turns in a row with no tool call. `4` by default; `0` is off. |
| Automatic run limit (`maxAutonomousRuns`) | Runs started by the goal per creation or `/goal-resume`. Unset is no limit; `0` disables automatic continuation. |
| Goal time limit (`maxGoalMinutes`) | Pause after this much active time. |
| Slow repeated idle replies (`idleContinuationBackoff`), advanced | Wait longer between idle replies instead of pausing. |
| Agent must say ready or waiting (`strictExecutionContract`), advanced | Lets the agent wait for something. |
| **Help when blocked** (advanced) | |
| Blocker oracle (`oracle.*`) | A second model advises before a goal is marked blocked. |
| **Focus and reminders** (advanced) | |
| Focus the only open goal (`autoSelectSingleGoal`) | Off by default. |
| Notice when no goal is focused (`hideUnfocusedBanner: true` hides it) | The widget and status hint. Terminal only. |
| Remind the agent of open goals (`hideUnfocusedPrompt: true` stops it) | The `[PI GOAL UNFOCUSED]` reminder. |
| Tell the agent how full its context is (`showContextUsage`) | Off by default. |

Two niche settings are only in the file: `showAutonomousRuns` (`false` hides the `Autonomous runs` line) and `stallTimeoutMinutes` (notes a goal with no activity for that long).

## Examples of extensibility

Small JavaScript modules and settings that change how pi-goal-x looks and reacts. Nothing is on by default, and none of it adds a command or changes the request, so the prompt cache is unaffected. Copy a file from [docs/examples](docs/examples/README.md) to `~/.pi/agent/` and point the global `module` setting at it. [Customising](docs/customising.md) has the full list.

### Goal progress in your tmux status bar

![pi running a goal, with the tmux status bar showing "goal: running 2/5"](assets/examples/tmux-status.png)

```json
{ "module": "~/.pi/agent/tmux-status.mjs" }
```

```text
# ~/.tmux.conf
set -g status-right '#(cat ~/.pi/agent/goal-status.txt)'
```

[tmux-status.mjs](docs/examples/tmux-status.mjs) writes one line to a file each time a task completes, and empties it when the goal ends.

### A Slack message when a goal finishes or stops

```json
{ "module": "~/.pi/agent/slack-notify.mjs" }
```

Set `SLACK_WEBHOOK_URL` in your shell. [slack-notify.mjs](docs/examples/slack-notify.mjs) posts on completion, pause and block.

### A one-line dashboard

![pi with the one-line dashboard "running 2/4 ▸ Implement unique_slug function with tests" above the editor](assets/examples/minimal-dashboard.png)

```json
{ "module": "~/.pi/agent/minimal-dashboard.mjs" }
```

[minimal-dashboard.mjs](docs/examples/minimal-dashboard.mjs) replaces the compact dashboard with one line and keeps the full one when you expand it.

### A gate before the auditor, and a cost log

[verify-gate.mjs](docs/examples/verify-gate.mjs) rejects a completion while your `verify` commands fail, and approves it without a model audit when your own checks file says `pass`. [cost-log.mjs](docs/examples/cost-log.mjs) appends the tokens and minutes of every finished goal to a CSV.

```json
{
  "verify": ["npm test", "npm run lint"],
  "module": ["~/.pi/agent/verify-gate.mjs", "~/.pi/agent/cost-log.mjs"]
}
```

More modules and whole setups (overnight runs, CI, task templates) are in [docs/examples](docs/examples/README.md) and [real-world-setups.md](docs/examples/real-world-setups.md).

## License

MIT
