# Milestones

- Kept #206's wire format (`pi-goal:rpc:v1:*`, the snapshot fields, the action names) so a host built on it still works. Rewrote the code.
- Dropped from #206: `task.reopen` (contradicts immutable completed tasks), the `inherit` auditor mode (same as `on`), a second copy of the task rules (`goal-task-actions.ts`). `task.complete` now runs `progressSpec`, the function `update_goal_task` uses.
- Added: action replies carry the new snapshot; `auditor.on` and `auditor.off` set a state (the terminal only toggles); snapshot types reuse the dashboard model's types; absent fields are left out.
- Two files, not three. The transport and `registerGoalRpc` stay in the startup graph (small); the snapshot and actions load on the first request.
