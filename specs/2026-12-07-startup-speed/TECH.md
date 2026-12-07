# How

- `goal-view.ts` imports `widgets/goal-widget.ts` on the first `showWidget`. A token (`widgetRequest`) stops a `clear` that lands during the load from being undone when the import finishes. `liveDisplayGoal` and the widget key moved into `goal-view.ts`, their only user.
- `goal-drafting-tools.ts` loads `goal-questionnaire.ts` when a questionnaire or proposal tool runs. `goal-completion.ts` loads the escape dialog when an audit is aborted.
- The dashboard, its renderer and model, and `questionnaire/*` and `goal-dialog-fit.ts` leave the start-up graph (20 files).
- Tests: the widget and dialog now appear a few ticks later, not synchronously. The shared harness's `resolveDialog` waits for the dialog to open and has a new `dialogOpened()`. Widget tests wait one `setImmediate`.
- `experiments/bench/extension-load.mjs` (`npm run bench:load`) measures load time in fresh processes. It is not part of the `bench:naf` gate, because that gate classifies rows against 10x targets and this one has a floor outside our code.
