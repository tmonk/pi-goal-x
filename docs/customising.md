# Customising pi-goal-x

Everything here is opt-in. With none of it set, pi-goal-x behaves exactly as before. Settings go in `pi-goal-x-settings.json`: globally in `~/.pi/agent/` or per project in `.pi/`. A project value beats a global one, one setting at a time. Add `"$schema"` pointing at [settings.schema.json](settings.schema.json) and your editor will complete the names. `/goal-status` shows where each value came from, and `/goal-refresh` re-reads the files.

Nothing on this page adds a command or a tool, and nothing changes the request unless you set `instructions.goal`, so the prompt cache is not affected.

| I want to... | Use |
| --- | --- |
| Shrink the dashboard or drop borders | `dashboard` |
| Change any wording | `texts` |
| Give the agent, auditor or draft extra rules | `instructions` |
| Draw my own dashboard, or react to events | `module` |
| Rename commands, rebind keys | `commands`, `keybindings` (`/goal-settings controls`) |
| Choose language | `locale` |
| Change auditor, oracle, limits, recovery, storage | the other settings in the README and [advanced usage](advanced-usage.md) |
| Drive pi-goal-x from another program | [host RPC](host-rpc.md) and the `pi-goal:event:v1` event below |

## Dashboard

```json
{
  "dashboard": {
    "mode": "line",
    "borders": false,
    "maxTaskRows": 3,
    "hideCompleted": true,
    "rows": { "file": false, "verify": false, "footer": false }
  }
}
```

- `mode`: `"full"` (default) or `"line"`, one row like `goal: running 3/10 ▸ t4 · 33m 22.8K`. Expanding the dashboard still shows the full view.
- `borders`: `false` draws the same rows without box lines.
- `maxTaskRows`: rows in the compact task list, 0 to 100. `0` keeps the `Tasks · ✓3 done · 7 open` row and drops the list. Unset sizes the list by terminal width.
- `hideCompleted`: finished and skipped tasks leave the list. They still count in `✓N done`, and the current task stays.
- `rows`: set any of `status`, `budget`, `scheduling`, `tasks`, `current`, `verify`, `stop` (blocker or pause reason), `file`, `footer` to `false` to hide it. The expanded dashboard follows `borders` and `rows` too.

## Your own wording

`texts` maps the English text to what you want to see. The key is the exact English string, with `{placeholders}` kept.

```json
{ "texts": { "goal: {status}": "{status}", "Goal paused.": "Paused." } }
```

It wins over `locale`. Only text shown in the terminal can change. Prompts the model reads are not affected. Each text is one line of at most 500 characters (no line breaks or control characters), and there can be at most 500 entries. The strings are the `t("...")` calls in `extensions/`.

## Extra instructions

```json
{
  "instructions": {
    "goal": "Use pnpm, never npm.",
    "auditor": "Reject any change without a test.",
    "draft": "Keep task lists under 8 tasks."
  }
}
```

Each is up to 4,000 characters, may not contain `[PI GOAL` or `<approved/>`-style tags (they could pass for goal policy or an audit verdict), and is added under `Additional instructions from the user:`. `goal` goes into the goal state the agent sees on each request. It is stable, so the cache works as usual, but changing it restarts the cache once. `auditor` goes to the completion auditor and `draft` to `/goal`, `/sisyphus` and `/goal-tweak`. Keep them short: every character in `goal` is sent on every request.

## Your own module

For anything the settings cannot do, write a small JavaScript file and point the **global** setting `module` at it. A project file cannot set it, because it runs code and a cloned repository must not be able to run its own. Relative paths start from `~/.pi/agent/`. See [examples/goal-module.mjs](examples/goal-module.mjs).

```js
export function dashboard(model, { width, theme, expanded, fit }) { return ["one or more lines"]; }
export function onEvent(event) { /* a goal event */ }
```

- `dashboard` draws the dashboard above the editor. Return an array of lines, or nothing to use the built-in one (so you can handle only the compact view). `model` is the same data as the host RPC `snapshot` (`status`, `taskProgress`, `taskTree`, `currentTask`, `usage`, `budget`, ...). `theme.fg(color, text)` colours text. `fit(text, width)` cuts text to a width. Lines are cut to the terminal width for you.
- `onEvent` gets every goal event: `goal_created`, `task_complete`, `goal_paused`, `audit_result`, `goal_completed` and the rest of the [ledger events](../extensions/goal-ledger-events.ts). Use it to send a notification, post to a chat, or write a log.

The module gets copies of the data, so it cannot change the goal. At most 50 rows are drawn, and a row with a line break becomes two rows. A module that cannot load, or throws, never breaks the session: the built-in behaviour is used and `/goal-status` reports `module: ... (problem: ...)`. The file loads at session start, so run `/reload` after editing it.

## If you make a mistake

A wrong value is reported by `/goal-status` and ignored; the rest of the file still applies. `/goal-settings` refuses to save over a file that has a mistake in it, so it never rewrites a file you edited by hand and got wrong. When it does save, it keeps `$schema`, `dashboard`, `texts`, `instructions` and `module` as they were. `instructions.goal` is part of the goal state, so it is only sent while a goal is active.

## Events for other extensions

Every goal event is also emitted on Pi's event bus, for any other extension or host:

```js
pi.events.on("pi-goal:event:v1", ({ v, event }) => { /* event.type, event.goalId, event.at, ... */ });
```

It is emitted after the event happens and never waits for a listener.
