# Host RPC

The terminal dashboard is a component that a real terminal draws. Pi's RPC mode drops components, so a host that runs Pi as a process (a web app, an editor, a workspace tool) cannot show it. The goal extension answers on Pi's event bus instead.

`snapshot` returns the same model the terminal draws, so the two cannot disagree. `settings` reads the settings. `action` runs a control through the code the terminal and the tools already use, and returns the new snapshot with the answer. Every slash command, every setting and every control the dashboard offers can be reached this way.

Nothing is added to a request, a tool or a prompt, so this has no effect on the prompt cache. The code loads when the first request arrives.

For a script or agent that runs Pi as a process, see [driving pi-goal-x](agents.md).

## Request and reply

```js
pi.events.emit("pi-goal:rpc:v1:request", { v: 1, requestId, sessionId, method: "snapshot" });
pi.events.on(`pi-goal:rpc:v1:reply:${requestId}`, reply => { /* { v, requestId, ok, data | error } */ });
```

- `requestId` is yours. Listen on its own channel and stop listening after the first reply.
- `sessionId` is the session your host is showing. A request for any other session is refused with `session_mismatch`, so a host never receives another conversation's goal.
- Replies come after the work is done. Time out after a few seconds and treat a timeout as unknown, not as "no change".
- Errors carry a code: `invalid_request`, `session_mismatch`, `unavailable` (no session yet), `unknown_method`, `unknown_action`, `not_focused`, `not_found`, `not_active`, `rejected` (a rule said no; the message says which), `failed`.

The extension does not push. Ask again when your own events fire (for example after `turn_end`, `agent_end` and goal tool results).

## `snapshot`

```ts
{
  v: 1, sessionId, at,
  focused: boolean, otherOpenGoals: number, tasksEnabled: boolean,
  expanded: boolean,                       // the terminal dashboard's own state
  goal: null | {
    id, title, objective,                  // objective cut at 12,000 characters
    status: { code: "running" | "idle" | "paused" | "blocked" | "budget_limited" | "complete",
              label, footerLabel, reason?, suggestedAction? },
    usage: { activeSeconds, tokens, footerBits },
    budget?: { used, total, percentage, remaining },
    taskProgress?: { completed, total, percentage },
    currentTask?: { id, title, depth, completedSubtasks, totalSubtasks, subtaskPercentage, verificationContract?, evidence? },
    taskTree: Array<{ id, title, status: "pending" | "complete" | "skipped", depth, isCurrent,
                      verificationContract?, evidence?, completedAt?, totalSubtasks, completedSubtasks }>,
    goalVerificationContract?, filePath?, scheduling: string[], idlePacing?
  },
  openGoals: Array<{ id, title, status, tokens, budget? }>,
  auditor: { enabled, mode: "on" | "off", reason, settingsEnabled, provider?, model?, thinkingLevel? },
  auditorProgress?: { phase, label?, currentTool?, percentage?, elapsedMs },   // only while an audit runs
  auditResult?: { verdict: "approved" | "disapproved" | "error", report, at },
  recentActivity: Array<{ at, kind, text, marker? }>,                          // latest 8
  settings: { maxAutonomousRuns?, idleContinuationBackoff, stallTimeoutMinutes? }
}
```

`taskTree` is flat, in display order; `depth` gives the shape. A field with no value is left out. Long text is cut: contracts 2,000, evidence 1,000, audit report 12,000, activity lines 240 characters.

## `settings`

Returns `{ v, effective, global, project, diagnostics }`: the settings in force, what each file sets, and any problems found in them.

## `action`

`params: { name, ...}`. The reply is `{ ok: true, snapshot }`.

| `name` | Params | Same as |
| --- | --- | --- |
| `command` | `id`, `args?` | any slash command, by id (see below) |
| `settings.set` | `scope` (`"global"` or `"project"`), `path` (list of keys), `value` | a change in `/goal-settings`, with the same checks and effects (for example the tool list follows `disableTasks`) |
| `settings.unset` | `scope`, `path` | clearing a setting in `/goal-settings` |
| `pause`, `resume`, `refresh` | none | `command` with `goal-pause`, `goal-resume`, `goal-refresh` |
| `auditor.on`, `auditor.off` | none | the auditor toggle, but you name the state, so repeating it is safe |
| `audit.abort` | none | the interrupt key during an audit: the goal keeps working, it is never an approval |
| `focus` | `goalId` | `/goal-focus` for a goal open in this session, without a dialog |
| `task.complete` | `taskId`, `evidence?` | `update_goal_task` with `status: "complete"`: contract evidence, finished subtasks, not already done or skipped |

### What reaches what

- **Commands.** `command` takes any id of the commands the extension registers: `goal`, `sisyphus`, `goal-direct`, `sisyphus-direct`, `goal-tweak`, `goal-pause`, `goal-resume`, `goal-clear`, `goal-list`, `goal-status`, `goal-refresh`, `goal-recovery`, `goal-focus`, `goal-unfocus`, `goal-settings`, `goal-cancel`. It runs the same handler as typing the command, with `args` as the text after it. What the command says reaches you as Pi's notifications, and one that asks a question (drafting, tweaking, clearing, repair) asks it through the host's own dialogs. A new command is reachable the day it is added, because the list is the extension's own.
- **Reading.** `snapshot` covers `get_goal` and `/goal-list`; `settings` covers the settings; `/goal-status` text comes from `command`.
- **Tools.** `get_goal`, `create_goal`, `update_goal`, `set_goal_tasks`, `update_goal_task` and the drafting tools are for the agent. A host does the same things through `goal-direct`, `goal-tweak`, `goal-pause`, `goal-clear` and `task.complete`, so the agent's completion audit and confirmations are never skipped.
- **Keybindings** only exist in a terminal. Their effect, a command, is the `command` action; the key mapping itself is a setting (`settings.set`).

Left out on purpose: reopening a complete task (completed tasks stay complete everywhere else) and skipping tasks (it needs a reason the agent gives).

An action changes the goal or the settings. There is no confirmation in this transport and any extension in the process can send a request, so ask the person in your own UI before you send one.
