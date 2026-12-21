# Extensibility: hooks, verify, profiles, templates, rules, sinks

The 0.37 customising work lets people change how pi-goal-x looks (`dashboard`, `texts`), what it says (`instructions`) and hear what it does (`module` with `onEvent`, the `pi-goal:event:v1` bus event). What is still missing is a way to change what it *decides*: when a goal may complete, when a task may start, when it should stop running by itself, and where its record goes.

This plan covers ten ideas. Each one is opt-in. With none of them set, pi-goal-x behaves exactly as it does today.

## Rules for all of it

- **No new commands, tools or tool values.** Everything is a setting, a module export, a file in a known folder, or a choice inside an existing command (`/goal`, `/goal-settings`).
- **The request prefix and the tool schema do not change.** Nothing here adds text to the system prompt, the policy block or the tool definitions. Text that reaches the agent arrives as a tool result or a draft message, which come after the cached prefix. The auditor has its own request and gets new evidence there.
- **Anything that runs code or a command is global-only**, like `module` today. A project file comes with a cloned repository and must not be able to run anything by itself. The one exception is `verify` in a project file, which runs only after you have seen and trusted it, the same way the verify command in a goal works today.
- **A broken module, hook or sink never breaks the session.** It is skipped, the built-in behaviour is used, and `/goal-status` shows the problem.
- **Every new setting** has a `docs/settings.schema.json` entry, shows its source in `/goal-status`, and has a copy-paste example in `docs/customising.md`.

## 1. Module hooks that can decide

Today the module can only watch (`onEvent`). Three new optional exports let it decide:

```js
// Before the auditor runs. Gets the goal and the results of the verify commands.
export async function beforeComplete(goal, { cwd, verify, signal }) {
  if (verify.some(v => !v.ok)) return { block: "Checks are failing." };
  return { note: "Coverage is 91%." };
}

// Before a task starts.
export function beforeTaskStart(task, { goal, cwd }) {
  if (task.title.startsWith("Deploy")) return { block: "Deploys are done by hand." };
}

// After the model auditor gives its verdict, before it is recorded.
export function onAuditResult(result, { goal, cwd }) {
  if (result.verdict === "approved" && !result.report.includes("tests")) return { block: "The auditor did not check the tests." };
}
```

Every hook returns nothing (carry on), `{ note }` (carry on and pass the note along) or `{ block }` (stop, with the reason). `beforeComplete` can also return `{ approve }` (see 5).

- A **blocked completion** goes back to the agent as "Goal completion rejected: …", like a failing verify command does now. No audit is spent. The goal stays active.
- A **blocked task start** goes back to the agent as the result of `update_goal_task`, and the task stays pending.
- `onAuditResult` can only make a verdict **stricter**: it can turn an approval into a rejection or add a note. It cannot turn a rejection into an approval. Anyone who wants that can turn the auditor off.
- If you press Escape to complete a goal yourself during the audit, no hook can stop it.
- A hook gets 30 seconds. A hook that throws or times out is skipped, you see a warning, and the problem shows in `/goal-status`. Notes are cut to 2,000 characters, and text that looks like a goal marker or an approval tag is removed, the same rule `instructions` already follows.
- `goal` and `task` are the same public model the dashboard and the host RPC `snapshot` use, not the internal record, so modules keep working when the internals change. `onEvent` gets the same model as a second argument: `onEvent(event, { goal })`.

## 2. Shell hooks for people who do not write JavaScript

A global-only `hooks` setting maps a goal event to a shell command:

```json
{ "hooks": { "goal_completed": "notify-send 'Goal done'", "goal_paused": "~/bin/goal-paused.sh" } }
```

- Keys are the ledger event names (`goal_completed`, `task_complete`, `goal_paused`, `audit_result`, …). An unknown name is a settings warning.
- The command runs in the project folder with the event as JSON on standard input and `PI_GOAL_EVENT` (the type), `PI_GOAL_ID` and `PI_GOAL_PROJECT` in the environment.
- Shell hooks only watch. They never hold up or change the goal. To gate a completion with a command, use `verify`.
- Each command gets 30 seconds. At most four run at once; extra events are dropped and counted in `/goal-status`.

## 3. Verify commands in settings

A goal can already name one verify command in its contract. `verify` puts the checks most people repeat in every goal into settings:

```json
{ "verify": ["npm test", "npm run lint"] }
```

- They run in order when the agent asks to complete a goal, after the goal's own verify command. The first failure rejects the completion with its output, and no audit is spent.
- When all pass, the auditor gets "`npm test` passed (exit 0)" and the end of the output as evidence, so it does not have to guess.
- From the global file they always run. From a project file they run only once you have trusted that exact list for that folder. You trust it when you confirm a draft or a tweak, or run `/goal-direct`, in that project (the moments the goal's own verify command is trusted today), or from the `verify` row in `/goal-settings`. An untrusted list is skipped and you are told, as today.
- `/goal-status` lists the commands, where they came from and whether they are trusted.

## 4. Profiles, switched in /goal-settings

Named groups of settings, for example a strict, expensive auditor and a quick, cheap one:

```json
{
  "profiles": {
    "strict": { "model": "claude-opus-5-5", "thinkingLevel": "high", "verify": ["npm test"] },
    "quick": { "model": "claude-haiku-5-5", "maxGoalMinutes": 30 }
  },
  "profile": "quick"
}
```

- `profile` picks one. Its values sit on top of the global and project settings, so a profile wins over both; environment variables still win over everything.
- `/goal-settings` gets a "profile" row in the existing list that offers the profile names, and `/goal-settings profile strict` switches directly. This is an argument to an existing command, like `/goal-settings controls`.
- A profile can set the auditor, oracle, limits, schedule, instructions, verify, dashboard and draft settings. It cannot set `module`, `hooks`, `sinks`, `commands`, `keybindings`, `disableTasks`, `goalsRoot`, `locale` or `texts`: those load at start, change the tool list, or run code, so they stay outside a quick switch.
- Profiles in a project file follow the project rules: no code, and their `verify` needs trust.
- `/goal-status` shows the active profile and marks values that came from it.
- A profile that changes `instructions.goal` restarts the prompt cache once, the same as editing that setting today. The docs say so.

## 5. Deterministic checks before the model auditor

This is `beforeComplete` from idea 1, with one more answer. A module that can tell for certain whether a goal is done can return `{ approve: "All 40 checks pass." }`. The goal then completes without a model audit, and the ledger records an audit with the auditor named `module`. `{ block }` rejects without an audit, and anything else falls through to the model auditor. This saves audit spend and makes completion repeatable for goals with a clear, checkable end.

We do not add a separate `audit` export, because it would run at the same moment as `beforeComplete` and do the same job.

## 6. Task templates

Markdown files in `.pi/goal-templates/` (project) or `~/.pi/agent/goal-templates/` (global). The file name is the template name; a project template beats a global one with the same name.

```markdown
---
description: Fix a bug with a failing test first
---
Start with a task that writes a failing test that shows the bug.
Verification contract: the new test passes. Verify command: `npm test`
```

- `/goal #bugfix login fails on Safari` drafts with the `bugfix` template. `/sisyphus #name …` works the same way.
- `/goal` with no text, when templates exist, first offers a list: "No template", then each template with its description.
- `#word` only picks a template when a file with that exact name exists. Otherwise the text is left alone, so `/goal #123 fix the issue` still works.
- The template is added to the draft message under "Use this template:", the same place `instructions.draft` goes. It does not reach the request prefix.
- A verify command in a template becomes part of the drafted goal and is trusted when you confirm the draft, as today.

## 7. Scheduler rules in settings

```json
{ "schedule": { "quietHours": "22:00-07:00", "pauseAtBudgetPercent": 90 } }
```

- `quietHours`: no automatic continuation between these local times. The goal is **held**, not paused: it stays active, the dashboard's scheduling row says "quiet until 07:00", and it carries on by itself when the window ends. A message you type still runs. Holding rather than pausing matters for the cache: a pause changes the policy block, a hold does not.
- `pauseAtBudgetPercent`: for a goal with a token budget, pause when this share of it is used, leaving the rest for you to decide on. The goal is paused with a reason, like any other limit.
- We leave out "max runs per day". `maxAutonomousRuns` already limits runs per start or resume, and a daily count would need new saved state.

## 8. Export sinks

A global-only `sinks` setting sends every goal event somewhere else, with no code:

```json
{
  "sinks": {
    "jsonl": "~/goal-log.jsonl",
    "webhook": "https://hooks.example.com/goal",
    "markdown": "~/notes/goals"
  }
}
```

- `jsonl`: appends `{ "v": 1, "project": "/path", "event": {...} }` per event. Each project already has `.pi/goals/goal_events.jsonl`; this is one log for all projects.
- `webhook`: POSTs the same JSON for each batch of events. Five-second limit, no retries, never waited on.
- `markdown`: when a goal completes or is aborted, writes `<date>-<goal id>.md` with the objective, the tasks and their evidence, the audit report and the usage.
- Global-only, because a project file must not be able to send your goals to an address it chose or write outside the project.

## 9. Several modules at once

`module` can be a list:

```json
{ "module": ["~/.pi/agent/slack.mjs", "~/.pi/agent/verify-gate.mjs"] }
```

- `dashboard`: the first module that returns lines draws it.
- `onEvent`: every module hears every event.
- `beforeComplete`, `beforeTaskStart`, `onAuditResult`: run in list order. The first `block` wins and stops the rest. For `beforeComplete`, `approve` counts only if no module blocks. Notes from all of them are kept.
- At most 8 modules. `/goal-status` shows each one and whether it loaded.

## 10. Examples gallery

`docs/examples/` gets small, working recipes, each a few lines, listed in `docs/examples/README.md` and linked from `docs/customising.md`:

- `minimal-dashboard.mjs` (today's `goal-module.mjs`, renamed and kept short)
- `slack-notify.mjs` (onEvent, posts on complete or pause)
- `tmux-status.mjs` (onEvent, writes a one-line status file for a status bar)
- `verify-gate.mjs` (beforeComplete, blocks on failing verify results, approves when a checks file says so)
- `no-deploy-tasks.mjs` (beforeTaskStart)
- `cost-log.mjs` (onEvent with the goal model, appends cost per finished goal to a CSV)
- `settings-recipes.md` (JSON for profiles, shell hooks, verify, schedule, sinks and templates)

Each module example is loaded and run by a test with a fake goal, so the gallery cannot rot.

## Not in this plan

- A `beforeTaskComplete` hook. It would follow the same shape as `beforeTaskStart` if people ask.
- Shell hooks that can block. `verify` covers command-based gates.
- Editing profiles or hooks inside `/goal-settings`. JSON is enough; `/goal-settings` only switches the active profile and trusts project verify commands.
