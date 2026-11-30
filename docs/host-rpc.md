# Host RPC (`pi-goal:rpc:v1`)

The TUI dashboard is a component factory registered with
`ctx.ui.setWidget("goal", (tui, theme) => component)`. Pi's RPC mode only
forwards string widget lines — component factories are dropped inside the Pi
process — so hosts that embed Pi as a child process (pi-workspace, pi-web,
editor integrations, custom apps) cannot mount it.

`extensions/goal-rpc.ts` publishes the *same* derived dashboard model over Pi's
public event bus. It adds no second source of truth: snapshots come from
`deriveGoalDashboardModel` plus the ledger and live accounting, and actions go
through the same service/command paths the TUI uses. The newest host context is
read from `core.sessionOwner`, never captured in a closure.

## Transport

```js
pi.events.emit("pi-goal:rpc:v1:request", request);
pi.events.on(`pi-goal:rpc:v1:reply:${request.requestId}`, reply => { ... });
```

```ts
interface GoalRpcRequest {
  v: 1;
  requestId: string;      // host-generated correlation id
  sessionId: string;      // host session consuming the reply
  method: "snapshot" | "action";
  params?: Record<string, unknown>;
}

interface GoalRpcReply<T> {
  v: 1;
  requestId: string;
  ok: boolean;
  data?: T;
  error?: { code: string; message: string };
}
```

Replies are emitted after the async work; hosts should time out (a few seconds
is enough for `snapshot`, longer for `action`) and treat a timeout as unknown,
not as "no change". Requests are answered only when:

- the extension has an active session context (`session_start` has run),
- `request.sessionId` equals that session's id (`session_mismatch` otherwise),
- the evidence is well formed (`invalid_request`).

## `snapshot` data

```ts
interface GoalRpcSnapshot {
  v: 1;
  sessionId: string;
  at: string;
  focused: boolean;
  otherOpenGoals: number;
  tasksEnabled: boolean;
  expanded: boolean;                       // TUI dashboard expansion state
  goal: null | {
    id: string;
    title: string;                         // display title
    objective: string;                     // truncated at 12k chars
    status: { code: "running" | "idle" | "paused" | "blocked" | "budget_limited" | "complete";
              label: string; footerLabel: string; reason?: string; suggestedAction?: string };
    usage: { activeSeconds: number; tokens: number; footerBits: string };
    budget?: { used: number; total: number; percentage: number; remaining: number };
    taskProgress?: { completed: number; total: number; percentage: number };
    currentTask?: { id: string; title: string; completedSubtasks: number; totalSubtasks: number; ... };
    taskTree: Array<{ id, title, status, depth, isCurrent, verificationContract?, evidence?,
                      completedAt?, totalSubtasks, completedSubtasks }>;
    goalVerificationContract?: string;
    filePath?: string;
    scheduling: string[];
    idlePacing?: string;
  };
  openGoals: Array<{ id, title, status, tokens, budget? }>;
  auditor: { enabled, mode: "on" | "off" | "inherit", reason, settingsEnabled, provider?, model?, thinkingLevel? };
  auditorProgress?: { phase, label?, currentTool?, percentage?, elapsedMs, stage? };
  auditResult?: { verdict: "approved" | "disapproved" | "error", report, at };
  recentActivity: Array<{ at, kind, text, marker? }>;   // latest 8
  settings: { maxAutonomousRuns?, defaultTokenBudget?, idleContinuationBackoff, stallTimeoutMinutes? };
}
```

`taskTree` is flat and ordered; `depth` gives the tree shape (0 = top level).
Nothing in the snapshot is fabricated: a missing goal (`goal: null`) means this
session has no focused goal, and `openGoals` lists the unfocused candidates.

## `action`

```js
{ v: 1, requestId, sessionId, method: "action",
  params: { name: "task.complete", taskId: "t2", evidence: "npm test passes" } }
```

| `name` | Params | Notes |
| --- | --- | --- |
| `pause` / `resume` | — | Same semantics as `/goal-pause` and `/goal-resume`. |
| `auditor.on` / `auditor.off` / `auditor.inherit` | — | Same as `/goal-auditor on|off|inherit`. |
| `audit.abort` | — | Same as `/goal-audit-abort`; continuing work, never approval. |
| `refresh` | — | Same as `/goal-refresh` (re-read storage caches). |
| `task.complete` | `taskId`, optional `evidence` | Applies plan-mode holds, focused task lookup, verification contracts, subtask order. |
| `task.reopen` | `taskId` | TUI-only relaxation, explicit human correction. |
| `focus` | `goalId` | Switch this session's goal focus (must be an open goal here). |

Success replies carry `{ ok: true }`; failures carry a stable code
(`held`, `not_active`, `not_found`, `not_complete`, `evidence_required`,
`subtasks_incomplete`, `skip_requires_update`, `unknown_action`, ...).

Mutating actions have **no interactive confirmation in this transport**: the
host must ask the human before sending the request. `evidence_required` means
the host should collect evidence and retry once with it.

## Minimal host example

```js
import { randomUUID } from "node:crypto";

function goalRpc(pi, sessionId, sessionCall) {
  return (method, params = {}) => new Promise((resolve, reject) => {
    const requestId = randomUUID();
    const off = pi.events.on(`pi-goal:rpc:v1:reply:${requestId}`, reply => {
      if (reply?.requestId !== requestId) return;
      off();
      reply.ok ? resolve(reply.data) : reject(Object.assign(new Error(reply.error.message), { code: reply.error.code }));
    });
    pi.events.emit("pi-goal:rpc:v1:request", { v: 1, requestId, sessionId, method, params });
  });
}

// snapshot every time the host window refreshes
const snapshot = await goalRpc(pi, sessionId, undefined)("snapshot");
// a confirmed click in the host UI
await goalRpc(pi, sessionId)("action", { name: "pause" });
```

The extension does not push state; hosts poll `snapshot` on their own refresh
events (pi-workspace refreshes on `turn_end`/`agent_end`/goal tool completion).

## Compatibility and limits

- Session-scoped only: a request from another session is refused rather than
  served that session's goal.
- Read-only by default; the action whitelist deliberately excludes drafting,
  tweaking, clearing, and settings dialogs because those need interactive
  confirmation the transport cannot provide.
- Snapshot text fields are bounded (objective 12k, audit report 12k, activity
  8 × 240 chars, evidence 1k) so a host envelope is never the reason a TUI
  feature cannot be shown.
- The RPC surface is additive: older hosts and terminals keep using the TUI
  widget, and removing the module changes nothing else.
