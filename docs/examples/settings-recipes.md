# Settings recipes

Copy what you need into `~/.pi/agent/pi-goal-x-settings.json` (global) or `.pi/pi-goal-x-settings.json` (project). The full list is in [customising.md](../customising.md).

## Profiles: a strict, expensive auditor and a quick, cheap one

```json
{
  "profiles": {
    "strict": { "model": "claude-opus-5-5", "thinkingLevel": "high", "verify": ["npm test"] },
    "quick": { "model": "claude-haiku-5-5", "maxGoalMinutes": 30 }
  },
  "profile": "quick"
}
```

Switch with `/goal-settings profile strict`.

## Verify commands for every goal

```json
{ "verify": ["npm test", "npm run lint"] }
```

In a project file they run only after you trust them: confirm a goal in that project, or use the `verify` row in `/goal-settings`.

## Shell hooks

```json
{ "hooks": { "goal_completed": "notify-send 'Goal done'", "goal_paused": "~/bin/goal-paused.sh" } }
```

The event is on standard input as JSON. `PI_GOAL_EVENT`, `PI_GOAL_ID` and `PI_GOAL_PROJECT` are set. Hooks only watch.

## Quiet hours and a budget limit

```json
{ "schedule": { "quietHours": "22:00-07:00", "pauseAtBudgetPercent": 90 } }
```

## Send every goal event somewhere

```json
{
  "sinks": {
    "jsonl": "~/goal-log.jsonl",
    "webhook": "https://hooks.example.com/goal",
    "markdown": "~/notes/goals"
  }
}
```

## Task templates

Save `~/.pi/agent/goal-templates/bugfix.md` (or `.pi/goal-templates/bugfix.md` in a project):

```markdown
---
description: Fix a bug with a failing test first
---
Start with a task that writes a failing test that shows the bug.
Verification contract: the new test passes. Verify command: `npm test`
```

Then `/goal #bugfix login fails on Safari`.

## Several modules

```json
{ "module": ["~/.pi/agent/tmux-status.mjs", "~/.pi/agent/verify-gate.mjs"] }
```
