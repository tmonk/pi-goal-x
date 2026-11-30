# Count all goal tokens, end child sessions cleanly, show the whole task list

Issues #203, #204 and #205 (all from one tester on 0.35.4).

## Behavior

- A goal's token usage is the uncached input and output tokens of every request it causes. That includes the turn that completes, pauses or blocks it, each completion audit (approved, rejected, failed or aborted) and each Blocker Oracle consultation.
- A turn that does not belong to a goal (an ordinary chat while the goal is paused) is not billed to it.
- The auditor and the Oracle end the extensions they start with `session_shutdown` before disposing the session, even when the audit fails.
- The confirmation dialog keeps a task and its wrapped contract lines together. If the terminal is too short for the list, the dialog says how many lines are not shown.

## Not changed

- Nothing is added to a request, a tool schema or the tool list. No new command, setting or tool.
- Budget enforcement before and between child requests (asked for in #203) is not done: the SDK gives no hook between a child's requests, and stopping an audit part way would skip verification.
- Selective extension inheritance for child sessions (#196, #205) stays open.
