# Milestones

- Ported the RPC surface from a local 0.34.1 adaptation to 0.35.4
  (`GoalSessionState` / `GoalView` / `GoalFocus`; settings moved to
  `settings/resolve.ts`).
- Removed the local-only `defaultTokenBudget` field and `AuditorWidgetProgress.stage`
  from the snapshot instead of reaching into private state.
- Upstream has no `/goal-auditor` or `/goal-audit-abort` command; auditor
  actions now set the per-goal boolean via `lifecycle.toggleAuditor` and
  `audit.abort` uses `view.abortAudit`.
- `core.sessionOwner.ctx` avoids both extra lifecycle handlers and a GoalView
  change: the session lifecycle already sets and clears it. A private
  `view.lastCtx` turned out to be a render scratch value that `render()` clears
  when no goal is shown, so it was rejected.
- The RPC implementation is loaded by a dynamic import from goal.ts, so hosts
  that never call it do not pay for the snapshot/panel imports. The
  startup-source guard still passes (829,904 of 830,000 bytes).
- Verified against a real Pi 1.7.0 RPC process with the pi-workspace bridge:
  snapshot, a confirmed action (pause) and the `not_focused` error path all
  round-trip.
- `npm run check` clean; `tests/goal-rpc.test.ts` 6/6; related suites 207/207.
