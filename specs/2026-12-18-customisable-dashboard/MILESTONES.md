# Milestones

- 2026-12-18: plan written from issue #264 and the existing widget code.
- 2026-12-18: scope widened by Tom to the whole extension: added texts, instructions, module and the event stream next to the dashboard settings. Dashboard renderer setting became the global `module` file.
- Engine source size bound in goal-runtime-speed.test.ts raised 530,000 -> 540,000 (+13.5 KB measured, mostly settings parsing and the dashboard options). Startup (light) bound untouched; the module file loads only when `module` is set.
- 2026-12-18: guardrails and tests for the customising settings (limits, reserved text, copies for the module, $schema kept on save, borderless render in every state). New tests: tests/goal-customising-guardrails.test.ts.
