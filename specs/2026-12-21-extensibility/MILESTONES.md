# Milestones

- 2026-12-21: plan written from the extensibility ideas thread and checked against `main` at a2941e2. Findings that changed the plan:
  - The engine is at 539,792 of 540,000 bytes and 74 of 75 files, so all behaviour must load lazily and the bound needs one justified raise (budget +8,000).
  - A goal can already carry one verify command with a per-folder trust list (`goal-verify-command.ts`). The `verify` setting builds on it instead of adding a second mechanism.
  - The separate "module audit check" idea runs at the same moment as `beforeComplete`, so it became `beforeComplete`'s `approve` answer.
  - Quiet hours hold the goal instead of pausing it, because a pause appends a new policy block.
  - New audit outcomes reuse `audit_started`/`audit_result` with `provider: "module"`; a new ledger event type would break older readers.
  - Each project already writes `.pi/goals/goal_events.jsonl`, so the `jsonl` sink is for one log across projects.
  - "Max runs per day" dropped: `maxAutonomousRuns` covers most of it and a daily count needs new saved state.
