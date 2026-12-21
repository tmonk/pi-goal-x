# Examples

Small recipes for [customising pi-goal-x](../customising.md). Each module is a few lines. Point the global `module` setting at the file you want, or list several.

| File | Hook | What it does |
| --- | --- | --- |
| [minimal-dashboard.mjs](minimal-dashboard.mjs) | `dashboard`, `onEvent` | A one-line dashboard |
| [slack-notify.mjs](slack-notify.mjs) | `onEvent` | Posts to Slack when a goal finishes or stops |
| [tmux-status.mjs](tmux-status.mjs) | `onEvent` | Writes a one-line status file for a status bar |
| [verify-gate.mjs](verify-gate.mjs) | `beforeComplete` | Blocks on failing checks, approves when a checks file says so |
| [no-deploy-tasks.mjs](no-deploy-tasks.mjs) | `beforeTaskStart` | Refuses tasks that start with "Deploy" |
| [cost-log.mjs](cost-log.mjs) | `onEvent` | Appends tokens and minutes per finished goal to a CSV |
| [settings-recipes.md](settings-recipes.md) | | JSON for profiles, verify, hooks, schedule, sinks and templates |
