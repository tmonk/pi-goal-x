# Milestones

- Late tokens: `GoalAccounting` remembers the goal it stopped timing (`stoppedGoalId`). `turn_end` bills the turn's tokens to it once. A new turn (`begin`) forgets it, so a later chat turn is not billed. A complete goal is not saved in that step: its archival at the end of the same turn writes it. Saving first made the buffered turn archive early and left the goal focused.
- Child tokens: the auditor and Oracle sum the usage of each assistant `message_end` in the child. The completion flow and the blocked flow bill them with `progress.chargeTokens`. The completion flow rebases the revision it checks after its own charge, so only changes by someone else count as "the goal changed during the audit".
- Child shutdown: `disposeChildSession` emits `session_shutdown` when the child's extension runner has handlers. `emitSessionShutdownEvent` is not exported by the SDK, so it uses the runner. Extensions are bound inside the same `try` as the prompt, so a failed bind also disposes.
- Dialog: the tasks section is every line up to the first blank line (or the box's bottom border), not lines that start with a checkbox.
- The auditor module is imported on first use. The change grew startup source past the 830,000 byte guard, and the auditor is only needed at completion time.
