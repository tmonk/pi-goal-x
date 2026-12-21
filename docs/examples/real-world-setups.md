# Real-world setups

Whole setups for situations that come up in practice. Each block goes in `~/.pi/agent/pi-goal-x-settings.json` (global) or `.pi/pi-goal-x-settings.json` (project). Modules named here are in this folder. Copy them to `~/.pi/agent/` first.

## Let it work overnight, and read the result in the morning

You start a big refactor at six and go home. You want it to stop at a sensible point, not burn your whole budget, and leave a note you can read with your coffee.

```json
{
  "schedule": { "quietHours": "00:00-06:00", "pauseAtBudgetPercent": 80 },
  "maxGoalMinutes": 240,
  "maxIdleTurns": 3,
  "verify": ["npm test"],
  "sinks": { "markdown": "~/notes/goals" },
  "hooks": { "goal_paused": "notify-send 'Goal paused'", "goal_completed": "notify-send 'Goal done'" }
}
```

Quiet hours hold the goal instead of pausing it, so it carries on by itself at six. `maxIdleTurns` stops a goal that has gone quiet. When it completes or stops, the markdown sink writes a note with the objective, the evidence and the audit report.

## Watch a goal from another room

A status line in tmux, a message on your phone when something needs you, and a log of what each goal cost.

```json
{
  "module": [
    "~/.pi/agent/tmux-status.mjs",
    "~/.pi/agent/slack-notify.mjs",
    "~/.pi/agent/cost-log.mjs"
  ]
}
```

Put the webhook in your shell profile: `export SLACK_WEBHOOK_URL=...`. After a few weeks, `goal-costs.csv` tells you what a typical goal costs, and which kinds are worth the auditor.

## Cheap to draft, strict to finish

Drafting and everyday work run on a fast model. When a goal is nearly done, switch to a careful auditor that also has to see the checks pass.

```json
{
  "profiles": {
    "daily": { "model": "claude-haiku-5-5", "maxGoalMinutes": 60 },
    "ship": {
      "model": "claude-opus-5-5",
      "thinkingLevel": "high",
      "verify": ["npm test", "npm run lint", "npm run build"],
      "instructions": { "auditor": "Reject any behaviour change that has no test." }
    }
  },
  "profile": "daily"
}
```

Run `/goal-settings profile ship` before the final push, and `/goal-settings profile daily` afterwards. `instructions.auditor` goes only to the auditor, so the agent's request and your prompt cache stay as they are.

## Run a goal without a person (CI, cron, scripts)

`pi -p "/goal ..."` runs a goal with no terminal. Nobody can press a key, so give it hard limits and a way to report.

```json
{
  "maxAutonomousRuns": 30,
  "maxGoalMinutes": 45,
  "schedule": { "pauseAtBudgetPercent": 90 },
  "verify": ["npm test"],
  "sinks": { "jsonl": "~/ci-goals.jsonl", "webhook": "https://hooks.example.com/goal" }
}
```

The `jsonl` file is one JSON event per line, so a later step can read it with `jq`. A goal that hits a limit pauses, and the `goal_paused` event reaches the webhook.

## Keep the agent away from files that are yours

For a repository where CI config, lock files and migrations are changed by people only.

```json
{ "module": ["~/.pi/agent/protect-paths.mjs", "~/.pi/agent/changelog-required.mjs"] }
```

A goal that touches a protected file, or changes source without touching the changelog, goes back to the agent with the reason. No audit is spent on it.

## Undo points for a risky refactor

```json
{ "module": "~/.pi/agent/checkpoint-refs.mjs" }
```

Every completed task saves the working tree as a git ref, with no commit on your branch. If task 4 breaks things: `git checkout refs/pi-goal/<goal id>/3 -- .`

## Several worktrees, one goal list

You keep a worktree per branch but want one place to see everything the agent is working on.

```json
{ "goalsRoot": "~/work/myproject-goals" }
```

Goals, archives and the ledger are shared. Focus stays per session, and a goal still needs an explicit `/goal-resume` before another session works on it.

## Task templates people actually use

Save these in `.pi/goal-templates/` (in the repository, so the team shares them). Start one with `/goal #bugfix login fails on Safari`.

`bugfix.md`

```markdown
---
description: Fix a bug with a failing test first
---
Start with a task that writes a failing test that shows the bug.
Then fix it, and finish with a task that runs the full test suite.
Verification contract: the new test passes. Verify command: `npm test`
```

`dependency-update.md`

```markdown
---
description: Update one dependency and prove nothing broke
---
Read the changelog of the new version and list the breaking changes in the first task.
Update the dependency, then fix each breaking change in its own task.
Do not update any other dependency.
Verification contract: build and tests pass, and the lock file changed only for this package.
```

`release.md` (use it with `/sisyphus #release`, so the steps run in order)

```markdown
---
description: Cut a release
---
1. Check the working tree is clean and on main.
2. Bump the version and add a changelog heading.
3. Run the full tests and the build.
4. Open the release pull request. Do not merge or tag it.
```

`docs-pass.md`

```markdown
---
description: Bring one doc page up to date with the code
---
Read the page, then read the code it describes. Fix every statement that no longer matches.
Do not rewrite sentences that are still true.
Verification contract: every command and setting name on the page exists in the code.
```
