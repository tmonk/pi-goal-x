# Milestones

- Measured load time and the floor (see PRODUCT.md).
- Lazy-loaded the widget and the dialogs; all 1,724 unit tests, lint, tsc, the package check, the live Pi lifecycle and the cache gate pass.
- 2026-12-13: with a goal, the engine now loads 75 files / 519 KB instead of 84 / 594 KB. The drafting tools, the draft prompts and the Oracle load only when a draft starts or is restored, or when the Oracle runs (`goal-oracle-marker.ts`, `goal-draft-start.ts`, `core.loadTools`). `bench:goal`, p50 of fresh processes: `session_start` warm about 85ms to 68ms, cold about 1.1s to 1.0s. A turn of hooks costs about 2ms once warm, mostly the atomic goal-file write, so there was nothing to win there. The request is unchanged: the tools are still registered at start.
- Next, if load time matters more: split `goal-events.ts` (33 KB). What is left is small files that every turn needs.
