# Tech: host-agnostic goal dashboard RPC

## Contract

`pi-goal:rpc:v1:request` / `pi-goal:rpc:v1:reply:<requestId>` on `pi.events`.
Request: `{v:1, requestId, sessionId, method: "snapshot"|"action", params?}`.
Reply: `{v:1, requestId, ok, data?, error?}` with stable error codes.

## Implementation

- `extensions/goal-rpc.ts`
  - `buildGoalRpcSnapshot(core, ctx)` — `deriveGoalDashboardModel(core.view.goalForDisplay(), ...)`
    plus `goalActivityEvents`, `core.view.auditProgress`, `core.view.auditResult`,
    and the resolved auditor state (`skipAuditor` + settings `disabled`). Text
    fields are bounded (objective/report 12k, activity 8 × 240, evidence 1k).
  - `performGoalRpcAction(core, ctx, name, params)` — pause/resume/refresh go
    through `core.invokeGoalCommand`; auditor actions set the per-goal boolean
    through `core.lifecycle.toggleAuditor` (no separate "inherit" upstream);
    `audit.abort` uses `core.view.abortAudit`; task mutations and focus use the
    service/`core.focus` paths.
  - `createGoalRpcSurface(core)` — one handler per surface; it reads
    `core.sessionOwner.ctx` per request instead of capturing an
    `ExtensionContext` in a closure, because hosts replace the context between
    hooks. `goal.ts` starts the lazy bootstrap once.
- `extensions/goal-task-actions.ts`
  - Headless task completion/reopen with the `update_goal_task` gates, shared
    error codes for the host, and `core.updateUI(ctx)` afterwards.
- `extensions/goal-events.ts` / `goal-view.ts`
  - No change: the RPC reads the current host context from
    `core.sessionOwner.ctx`, which the session lifecycle already maintains and
    clears on teardown. A private `view.lastCtx` is a render scratch value, so
    it was deliberately not reused.
- `extensions/goal-rpc-bootstrap.ts`
  - goal.ts starts the subscription with a dynamic import, so the snapshot
    implementation is not in the startup import graph (the startup-source guard
    still passes with 96 bytes to spare: 829,904 of 830,000).

## Validation

- `tests/goal-rpc.test.ts`: snapshot shape/tree, session mismatch, unknown
  method/action, evidence requirement, subtask gate, reopen validation, and a
  real pause through the command path.
- `npm run check` (tsc, strict) and the unit suite.
- The first host consumer (pi-workspace's `pi-workspace-goal-x` bridge) has a
  real-process end-to-end test covering snapshot, an action, and an error code.

## Risks

- The action whitelist bypasses model-facing tool gating by design; the host is
  responsible for confirming mutations. Documented in `docs/host-rpc.md`.
- `audit.abort` leaves the goal in `awaiting-choice`; a host without a choice
  dialog must resolve it through its own UI or continue working.
