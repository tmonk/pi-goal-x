# Changelog

The Pi Roam plugin's releases. The pi extension has its own [changelog](../CHANGELOG.md).

## [0.1.0] - not released yet

First version, on the same goal logic as the pi extension. See the README for what works so far.

Works in sessions on other machines, on a copy of the goal files. A goal made in pi can be resumed and finished in Roam, and taken back, with its budget, wait and runs used. On another machine, your own settings, templates, trusted verify commands and `goalsRoot` goals are used.

The goal commands are listed as you type `/`, and a completion shows its verdict in the chat.

The Goal chip and view use Pi Roam's own parts: a status chip, task list and progress bars, notices and buttons, on desktop and phone, light and dark.

Drafting from the Goal view: goals, Sisyphus goals and changes to a goal, confirmed on cards.

⌘K commands to open, pause, resume, draft and start a goal.

Typed `/goal` commands work in the chat, sent with one Enter. Fixed: "Continue the draft" started a new draft instead.

Shell hooks, sinks and your own module hear goal events. A module's decision hooks (such as `beforeComplete`) work.

Goal settings in the Goal view, saved for this project or for all your projects.

The blocker Oracle works. As in pi, tool calls are refused during a draft and after a goal stops, and the agent gets the auditor's rejection, stall notes and what compaction dropped. Fixed: a task could not be marked done in the run that added the task list, and other tools' work was not counted. An auditor or Oracle provider can be named as in pi.

Typed commands that only control or show the goal run without a model request, and pausing stops the command that is running. The Goal view's time counts up while a command runs.

Chats are the same in pi and in Roam, kept in step by themselves, with their focused goal. The chat shows where a pause stopped the agent.
