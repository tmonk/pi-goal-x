# Host RPC for the goal dashboard

PR #206 (YsDirector) asked for it. Hosts that run Pi as a process cannot mount the terminal dashboard, so they cannot show goal progress at all.

## Behavior

- A host asks over the event bus and gets the same dashboard model the terminal draws, plus a few controls.
- Only the session the host names is served.
- Controls reuse the terminal's and the tools' code, so their rules apply. Task completion uses the `update_goal_task` checks.
- No confirmation dialog: the host asks its user first.

## Not included, on purpose

- Reopening a complete task: completed tasks are immutable everywhere else.
- Skipping tasks, drafting, tweaking, clearing, settings: they need a dialog or a reason.
- Pushing changes: hosts ask again on their own events.
- No effect on any request, tool or prompt, so none on the prompt cache.
