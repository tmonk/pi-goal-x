# Host RPC

The terminal dashboard is a component that a real terminal draws. Pi's RPC mode drops components, so a host that runs Pi as a process (a web app, an editor, a workspace tool) cannot show it. The goal extension answers on Pi's event bus instead.

`snapshot` returns the same model the terminal draws, so the two cannot disagree. `action` runs a few controls through the code the terminal and the tools already use, and returns the new snapshot with the answer.

Nothing is added to a request, a tool or a prompt, so this has no effect on the prompt cache. The code loads when the first request arrives.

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

## `action`

`params: { name, ...}`. The reply is `{ ok: true, snapshot }`.

| `name` | Params | Same as |
| --- | --- | --- |
| `pause`, `resume` | none | `/goal-pause`, `/goal-resume` |
| `refresh` | none | `/goal-refresh` |
| `auditor.on`, `auditor.off` | none | the auditor toggle, but you name the state, so repeating it is safe |
| `audit.abort` | none | `/goal-audit-abort`: the goal keeps working, it is never an approval |
| `focus` | `goalId` | `/goal-focus` for a goal open in this session |
| `task.complete` | `taskId`, `evidence?` | `update_goal_task` with `status: "complete"`: contract evidence, finished subtasks, not already done or skipped |

Left out on purpose: reopening a complete task (completed tasks stay complete everywhere else), skipping tasks, and anything that needs a dialog (drafting, tweaking, clearing, settings).

An action changes the goal. There is no confirmation in this transport and any extension in the process can send a request, so ask the person in your own UI before you send one.
