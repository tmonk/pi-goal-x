# Customising pi-goal-x

Everything here is opt-in. With none of it set, pi-goal-x behaves exactly as before. Settings go in `pi-goal-x-settings.json`: globally in `~/.pi/agent/` or per project in `.pi/`. A project value beats a global one, one setting at a time. Add `"$schema"` pointing at [settings.schema.json](settings.schema.json) and your editor will complete the names. `/goal-status` shows where each value came from, and `/goal-refresh` re-reads the files.

Nothing on this page adds a command or a tool, and nothing changes the request unless you set `instructions.goal`, so the prompt cache is not affected. Settings that run a command or code (`module`, `hooks`, `sinks`) are read only from the global file, because a project file comes with a cloned repository.

| I want to... | Use |
| --- | --- |
| Shrink the dashboard or drop the panel | `dashboard` |
| Change any wording | `texts` |
| Give the agent, auditor or draft extra rules | `instructions` |
| Draw my own dashboard, or react to events | `module` |
| Decide when a goal may complete or a task may start | `module` hooks, `verify` |
| Run a shell command on an event | `hooks` |
| Switch between a strict and a quick setup | `profiles`, `profile` |
| Start goals from a saved outline | task templates |
| Keep goals from running at night, or stop at a budget share | `schedule` |
| Keep a log of every goal, or post it somewhere | `sinks` |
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
- `borders`: `false` is the same as `"style": "plain"`.
- `maxTaskRows`: rows in the compact task list, 0 to 100. `0` keeps the `Tasks · ✓3 done · 7 open` row and drops the list. Unset sizes the list by terminal width.
- `hideCompleted`: finished and skipped tasks leave the list. They still count in `✓N done`, and the current task stays.
- `rows`: set any of `status`, `budget`, `scheduling`, `tasks`, `current`, `verify`, `stop` (blocker or pause reason), `file` (expanded view only), `footer` to `false` to hide it. The expanded dashboard follows `borders` and `rows` too.

### Changing how it looks

Everything below is display only. The defaults are the look you already have.

```json
{
  "dashboard": {
    "style": "box",
    "pill": "brackets",
    "bar": "blocks",
    "times": false,
    "markers": { "current": ">", "done": "x" },
    "colors": { "success": "#7ee787", "edge": "accent", "panel": "none" }
  }
}
```

- `style`: `"panel"` (default) is shaded rows with a coloured left edge. `"box"` draws box lines (`╭─╮`, `│`, `╰─╯`) in the status colour. `"plain"` has no panel at all.
- `pill`: the status label. `"filled"` (default) is a solid label, `"text"` is plain bold text, `"brackets"` is `[RUNNING]`.
- `bar`: `"slim"` (default, `━━━━`), `"blocks"` (`████░░`) or `"ascii"` (`[###---]`).
- `times`: `false` hides the time column.
- `spacing`: `false` drops the blank rows, for a shorter dashboard.
- `markers`: the task markers `current`, `done`, `skipped` and `pending`, one or two characters each (defaults `▸ ✓ ~ ·`).
- `colors`: a colour for any role below. A value is a name from your Pi theme (such as `accent` or `success`) or `#rrggbb`. A name your theme does not have is ignored. Terminals without true colour may show a hex value approximately.

| Role | Used for |
| --- | --- |
| `success` | done tasks, a running goal, the bar |
| `accent` | the current task marker |
| `error` | a blocked goal |
| `mdHeading` | a paused or budget-limited goal |
| `muted`, `dim`, `text` | normal, faded and bright text |
| `warning` | warnings |
| `panel` | the panel background (`none` for no shading) |
| `band` | the current task's background (`none` for no shading) |
| `edge` | the left edge or box lines in every state (otherwise they follow the status) |

The audit card uses the same look. `/goal-status` stays plain text, and your own `module` dashboard is not changed.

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

For anything the settings cannot do, write a small JavaScript file and point the **global** setting `module` at it. A project file cannot set it, because it runs code and a cloned repository must not be able to run its own. Relative paths start from `~/.pi/agent/`. More are in [examples](examples/README.md), including [whole setups for real situations](examples/real-world-setups.md).

```js
export function dashboard(model, { width, theme, expanded, fit }) { return ["one or more lines"]; }
export function onEvent(event, { goal }) { /* a goal event, and the goal as the dashboard sees it */ }
```

- `dashboard` draws the dashboard above the editor. Return an array of lines, or nothing to use the built-in one (so you can handle only the compact view). `model` is the same data as the host RPC `snapshot` (`status`, `taskProgress`, `taskTree`, `currentTask`, `usage`, `budget`, ...). `theme.fg(color, text)` colours text. `fit(text, width)` cuts text to a width. Lines are cut to the terminal width for you.
- `onEvent` gets every goal event: `goal_created`, `task_complete`, `goal_paused`, `audit_result`, `goal_completed` and the rest of the [ledger events](../extensions/goal-ledger-events.ts). Use it to send a notification, post to a chat, or write a log.

`onEvent` gets the goal only if it is written with two parameters. The module gets copies of the data, so it cannot change the goal. At most 50 rows are drawn, and a row with a line break becomes two rows. A module that cannot load, or throws, never breaks the session: the built-in behaviour is used and `/goal-status` reports `module: ... (problem: ...)`. The file loads at session start, so run `/reload` after editing it.

### Hooks that decide

Three more optional exports let a module decide. Each returns nothing (carry on), `{ note: "text" }` (carry on and tell the agent or the auditor) or `{ block: "reason" }` (stop).

```js
// Before the auditor runs. `verify` holds the result of each verify command.
export async function beforeComplete(goal, { cwd, verify, signal }) {
  if (verify.some(v => !v.ok)) return { block: "Checks are failing." };
  return { note: "Coverage is 91%." };       // or { approve: "All 40 checks pass." }
}
// Before a task starts.
export function beforeTaskStart(task, { goal, cwd }) {
  if (task.title.startsWith("Deploy")) return { block: "Deploys are done by hand." };
}
// After the model auditor answers, before the answer is recorded.
export function onAuditResult(result, { goal, cwd }) {   // result: { verdict, report, model }
  if (result.verdict === "approved" && !result.report.includes("tests")) return { block: "The auditor did not check the tests." };
}
```

- A blocked completion goes back to the agent as `Goal completion rejected by your module: ...`. No audit is spent, and the goal stays active.
- `{ approve }` from `beforeComplete` completes the goal without a model audit. The ledger records an audit with provider `module`. A `block` from any module wins over an `approve`.
- A blocked task start is the answer to `update_goal_task`, and the task stays pending. In a batch the whole batch is refused.
- `onAuditResult` can only make a verdict stricter: an approval can become a rejection, and notes can be added. A rejection never becomes an approval. If you want to skip the auditor, use `approve`, or turn the auditor off.
- If you press Escape to complete a goal yourself during the audit, no hook can stop it.
- A hook gets 30 seconds, and `signal` is aborted when the time is up. A hook that throws or times out is skipped and `/goal-status` shows the problem. Notes and reasons are cut to 2,000 characters, and goal markers and approval tags are removed from them.
- `goal` and `task` are the same data the dashboard and the host RPC `snapshot` use, as copies.

### Several modules

`module` can be a list of up to 8 files: `{ "module": ["~/.pi/agent/slack.mjs", "~/.pi/agent/verify-gate.mjs"] }`. The first module that returns dashboard lines draws it. Every module hears every event. The decision hooks run in list order, and the first `block` wins and stops the rest. `/goal-status` lists each file and whether it loaded.

## Verify commands

```json
{ "verify": ["npm test", "npm run lint"] }
```

When the agent asks to complete a goal, these run in order, after the goal's own verify command. The first failure rejects the completion with its output, and no audit is spent. When all pass, the auditor is told which commands passed and sees the end of their output. They are skipped when `disableContracts` is on. Press Escape to cancel a command that is running.

From the global file they always run. From a project file they run only after you trust that exact list for that folder: confirm a draft or a tweak or use `/goal-direct` in that project, or pick the `verify` row in `/goal-settings`. Until then they are skipped and you are told.

## Shell hooks

```json
{ "hooks": { "goal_completed": "notify-send 'Goal done'", "goal_paused": "~/bin/goal-paused.sh" } }
```

The keys are the [ledger event names](../extensions/goal-ledger-events.ts). The command runs in the project folder with the event as JSON on standard input, and `PI_GOAL_EVENT`, `PI_GOAL_ID` and `PI_GOAL_PROJECT` in the environment. Hooks only watch: they never hold up or change a goal. To gate a completion with a command, use `verify`. A command gets 30 seconds, at most four run at once, and events that arrive while four are running are dropped and counted in `/goal-status verbose`.

## Profiles

```json
{
  "profiles": {
    "strict": { "model": "claude-opus-5-5", "thinkingLevel": "high", "verify": ["npm test"] },
    "quick": { "model": "claude-haiku-5-5", "maxGoalMinutes": 30 }
  },
  "profile": "quick"
}
```

`profile` picks one. Its values sit above the project and global settings; environment variables still win over everything. Switch with `/goal-settings profile strict`, or the `profile` row in `/goal-settings`. A profile may set the auditor, oracle, limits, `schedule`, `instructions`, `verify`, `dashboard` and draft settings, and nothing else: `module`, `hooks`, `sinks`, `commands`, `keybindings`, `disableTasks`, `goalsRoot`, `locale` and `texts` load at start, change the tool list, or run code. A project file can define profiles too, but with no code in them. A profile that changes `instructions.goal` restarts the prompt cache once, like editing that setting. `/goal-status verbose` shows the profile, and values that came from it are marked `profile`.

## Quiet hours and budget limit

```json
{ "schedule": { "quietHours": "22:00-07:00", "pauseAtBudgetPercent": 90 } }
```

`quietHours` (local time, may cross midnight): no automatic continuation in this window. The goal is held, not paused. It stays active, the dashboard says `Quiet hours until 07:00`, and it carries on by itself when the window ends. A message you type still runs. `pauseAtBudgetPercent`: a goal with a token budget pauses when this share of it is used, and you decide what to do with the rest.

## Sinks

```json
{ "sinks": { "jsonl": "~/goal-log.jsonl", "webhook": "https://hooks.example.com/goal", "markdown": "~/notes/goals" } }
```

- `jsonl`: one line per event, `{ "v": 1, "project": "/path", "event": {...} }`, for every project in one file.
- `webhook`: each batch of events is POSTed as JSON (`{ "v": 1, "project": "/path", "events": [...] }`). Five seconds, no retries, never waited on.
- `markdown`: when a goal completes or is aborted, a `<date>-<goal id>.md` note with the objective, tasks and evidence, the audit report and the usage.

A sink that cannot write is skipped, and `/goal-status verbose` shows the problem. When the session ends, pi waits up to five seconds for a webhook or `onEvent` call that is still going.

## Task templates

A markdown file in `.pi/goal-templates/` (project) or `~/.pi/agent/goal-templates/` (global) is a template. The file name is its name (`a-z`, `0-9`, `-`), and a project template beats a global one with the same name.

```markdown
---
description: Fix a bug with a failing test first
---
Start with a task that writes a failing test that shows the bug.
Verification contract: the new test passes. Verify command: `npm test`
```

`/goal #bugfix login fails on Safari` drafts with the `bugfix` template, and `/sisyphus #name ...` works the same way. `/goal` with no text offers the list when templates exist. `#word` picks a template only if a file with exactly that name exists, so `/goal #123 fix the issue` is left alone. The template is added to the draft message under `Use this template:`, so the cached prefix does not change. A verify command in a template is trusted when you confirm the draft, as usual.

## If you make a mistake

A wrong value is reported by `/goal-status` and ignored; the rest of the file still applies. `/goal-settings` refuses to save over a file that has a mistake in it, so it never rewrites a file you edited by hand and got wrong. When it does save, it keeps `$schema`, `dashboard`, `texts`, `instructions`, `module`, `hooks`, `verify`, `profiles`, `schedule` and `sinks` as they were. `instructions.goal` is part of the goal state, so it is only sent while a goal is active.

## Events for other extensions

Every goal event is also emitted on Pi's event bus, for any other extension or host:

```js
pi.events.on("pi-goal:event:v1", ({ v, event }) => { /* event.type, event.goalId, event.at, ... */ });
```

It is emitted after the event happens and never waits for a listener.
