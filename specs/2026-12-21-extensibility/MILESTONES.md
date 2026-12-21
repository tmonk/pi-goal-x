# Milestones

- 2026-12-21: plan written from the extensibility ideas thread and checked against `main` at a2941e2. Findings that changed the plan:
  - The engine is at 539,792 of 540,000 bytes and 74 of 75 files, so all behaviour must load lazily and the bound needs one justified raise (budget +8,000).
  - A goal can already carry one verify command with a per-folder trust list (`goal-verify-command.ts`). The `verify` setting builds on it instead of adding a second mechanism.
  - The separate "module audit check" idea runs at the same moment as `beforeComplete`, so it became `beforeComplete`'s `approve` answer.
  - Quiet hours hold the goal instead of pausing it, because a pause appends a new policy block.
  - New audit outcomes reuse `audit_started`/`audit_result` with `provider: "module"`; a new ledger event type would break older readers.
  - Each project already writes `.pi/goals/goal_events.jsonl`, so the `jsonl` sink is for one log across projects.
  - "Max runs per day" dropped: `maxAutonomousRuns` covers most of it and a daily count needs new saved state.
- 2026-12-21: implemented in the order of TECH.md. Notes:
  - Engine source is 547,739 bytes (+7,947) in 75 files; the bound is raised to 548,000 with a comment. Startup source is 47,941 (bound 50,000). Everything that runs (hooks runner, outbound, templates, status lines, menu rows) loads only when its setting is used.
  - Tightened to fit the budget: the settings parsers share one function (`settings/extras.ts`); module-list support, event delivery and the module call in `goal-events.ts` replaced the old module code; `copyResolvedSettings` copies the new keys in one loop.
  - Event delivery moved into the lazy `goal-outbound.ts` (module `onEvent`, shell hooks, sinks), so the listener in `goal-events.ts` got smaller, not bigger.
  - Hook timeouts are not `unref`'d: the completion flow awaits the hook, so the timer has to fire.
  - Hooks get a fresh `AbortSignal` that the runner aborts on timeout; a caller's signal could not be cloned.
  - `approve` records `audit_started`/`audit_result` with provider `module` and the module file names as the model. No new ledger event type.
  - The quiet-hours row in the dashboard is added in the widget only (`Quiet hours until HH:MM`), not in the shared dashboard model.
  - Tests: settings, hooks runner, completion hooks, task-start hook, scheduler rules and scheduler, outbound (real shell hooks, a local HTTP server, markdown files), templates, profiles and menu, examples, and an all-settings request/tool comparison in the cache rules test.
