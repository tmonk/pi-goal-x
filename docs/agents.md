# Driving pi-goal-x from a script or another agent

This page is for whatever sits in the user's seat: a script, CI, or an AI that runs Pi itself.

## Pick a mode

| You want | Use |
|---|---|
| Run a goal and get the result | `pi -p` |
| The same, with every event | `pi --mode json -p` |
| Answer dialogs, pause and resume while it runs | `pi --mode rpc` |
| The panel a person sees | the terminal, for example inside tmux |

## `pi -p` and JSON

```sh
pi -p "/goal-direct Fix the failing test in parser.ts"
echo $?
```

The command returns when the goal stops. Goal commands print their messages.

| Exit code | The goal is |
|---|---|
| 0 | complete |
| 1 | unknown: Pi itself failed (provider error, bad key); also a refused `/goal-clear` |
| 3 | blocked |
| 4 | paused |
| 5 | out of token budget |
| 6 | still open: it is waiting (a wait, quiet hours, idle backoff) or was not continued |

The last line says how it ended, for example `Goal mxyl0ay0-xaszk5: blocked. Needs an API key`. In JSON mode it goes to stderr.
A run that did no goal work exits as Pi normally would.

To bound a run, give the goal a token budget or set `maxAutonomousRuns` or `maxGoalMinutes`. See [advanced usage](advanced-usage.md).

- **Focus belongs to the session.** A new `pi -p` starts with no focused goal. Add `-c` to continue the last session, or set `autoSelectSingleGoal` to pick up the only open goal. With a focused active goal, any prompt continues the goal until it stops.
- **Nothing asks you to confirm.** With no screen, `/goal` drafts and `/goal-tweak` changes are accepted as proposed. Set `PI_GOAL_AUTO_CONFIRM=0` to refuse task list changes.
- **`/goal-clear` is refused** because it needs a person. Use RPC or the terminal.
- A mistyped command such as `/goal-stauts` is sent to the model as ordinary text.

## RPC

Send commands as prompts, for example `{"type":"prompt","message":"/goal-pause"}`.
Dialogs and command messages arrive as `extension_ui_request` events. Answer dialogs with `extension_ui_response`.

**Don't treat `agent_settled` as the end.** It fires between goal turns. Watch for `pi-goal-state` entries instead. JSON mode has them too.

```json
{"type":"entry_appended","entry":{"type":"custom","customType":"pi-goal-state","data":{"v":1,"goalId":"…","status":"complete","next":"none"}}}
```

- `status`: `active`, `paused`, `blocked`, `budget_limited`, `complete`, or `none` when the goal was cleared or unfocused.
- `next`: `turn` (another turn is coming), `wait` (it will wake by itself or on a signal), or `none` (the run is over until you do something).
- `reason`: why it is paused or blocked, when known.

An entry is written when this changes, after a turn settles or a goal command runs. It is never sent to the model.

## Reading a goal from outside

Each open goal is a file, `.pi/goals/active_goal_*.md`, that starts with a JSON object: `status`, `pauseReason`, `taskList`, `usage`.
`.pi/goals/goal_events.jsonl` is the history. Finished goals move to `.pi/goals/archived/`.
`active` means the goal is open, not that a process is running it.

[Hooks and sinks](customising.md) can push events to you. A Pi extension can use the [host RPC](host-rpc.md).

## Terminal (tmux)

Default tmux drops `Ctrl+Shift+T` and `Ctrl+Shift+A`. Add to `~/.tmux.conf`:

```
set -s extended-keys on
set -s extended-keys-format csi-u
```

Or use commands, or set other keys under `/goal-settings` → **Commands, keys and pause order**.
`Escape` pauses the goal (in the expanded panel the first press only collapses it). Don't send it to close things.
Read the screen before sending text: while a dialog is open, `Enter` answers it.
