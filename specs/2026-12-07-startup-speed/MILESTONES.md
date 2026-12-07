# Milestones

- Measured load time and the floor (see PRODUCT.md).
- Lazy-loaded the widget and the dialogs; all 1,724 unit tests, lint, tsc, the package check, the live Pi lifecycle and the cache gate pass.
- Next, if load time matters more: split the command handlers, and `goal-update-flows`/`goal-oracle`, which are about 7% of the bytes. Each is a small gain.
