# Host-agnostic goal dashboard RPC

Hosts that embed Pi as a process (pi-workspace, pi-web, editor integrations,
custom apps) drive it in RPC mode. That mode forwards only string widget lines;
the component factory behind the goal dashboard is dropped inside the Pi process,
so those hosts cannot show goal progress or usage at all, and there is no
supported way to read it. Patching Pi's RPC facade would couple hosts to private
pi-tui internals.

## Behavior

- Any Pi host can read one derived snapshot of the focused goal: status,
  elapsed time, token usage, budget, task tree, current task, verification
  contracts, recent activity, auditor state and progress, last audit result,
  open goals, and display settings.
- The snapshot is derived from the same model the TUI renders; it is never a
  second source of truth and never reconstructed from terminal text or files.
- Hosts can drive a small, explicit action set: pause, resume, auditor
  on/off/inherit, abort audit, refresh, complete/reopen a task, and switch focus.
- Actions apply the same service gates as the TUI and tools: active goal only,
  verification evidence, subtask order, focused-operation revision.
- Requests carry the caller's session id. A different session is refused, not
  served another conversation's goal.
- Mutating actions have no transport-level confirmation; the host must confirm
  with the human. The action list deliberately excludes drafting, tweaking,
  clearing and settings dialogs.

## Out of scope

- Streaming/push updates: hosts refresh on their own lifecycle hooks.
- Rendering: the host owns the UI; this contract only publishes data and actions.
- Authentication: the transport is the host's in-process event bus.
