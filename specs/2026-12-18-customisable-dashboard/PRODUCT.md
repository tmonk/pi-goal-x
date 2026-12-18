# Customisable dashboard

Issue #264: people want a smaller dashboard (phones), no borders, fewer rows, or their own look, without cloning the repo.

## Goal

Make the dashboard as easy to change as possible, for a person editing one JSON file and for an agent doing it for them. Display only: nothing here touches the prompt, the tools or the request, so the prompt cache is unaffected.

## Three levels, each simpler than the next one up

1. **Settings.** A `dashboard` object in `pi-goal-x-settings.json` (global or project):
   - `mode`: `"full"` (default) or `"line"`, a single line such as `goal: running 3/10 ▸ lane-goalx · 33m 22.8K`.
   - `borders`: `false` removes the box lines and keeps the text.
   - `maxTaskRows`: how many task rows the compact list shows. `0` hides the list.
   - `hideCompleted`: finished tasks leave the list and stay in the `✓N done` count.
   - `rows`: switch single rows off: `status`, `budget`, `scheduling`, `tasks`, `current`, `verify`, `stop` (blocker/reason), `file`, `footer`.
2. **Your own module.** The global `module` setting points to a small JS file. `dashboard(model, ctx)` draws the dashboard, `onEvent(event)` hears every goal event. No clone, no build. Global settings only, because it runs code.
3. **Host RPC** (already exists, `docs/host-rpc.md`) and the new `pi-goal:event:v1` bus event for other extensions and hosts.

And beyond the dashboard (Tom: every part that can be customised should be):

- `texts`: your wording for any text shown in the terminal.
- `instructions.goal|auditor|draft`: extra rules added to the agent state, the audit prompt and the draft prompt. Opt-in; `goal` is the only one that reaches every request, so it is stable, capped at 4,000 characters, and documented as a one-time cache restart when changed.
- Already configurable and now listed in one place (`docs/customising.md`): commands, keys, language, auditor, oracle, limits, recovery, storage root.

## Rules

- Defaults do not change. With no `dashboard` setting the output is identical to today.
- A broken renderer never breaks the session: the built-in dashboard is drawn and the problem shows once as a notice.
- Every option is in `/goal-status` provenance, has a JSON schema entry (`docs/settings.schema.json`) so editors and agents get exact names and types, and is documented with copy-paste examples in `docs/customising.md`.
- No new commands, tools or tool values.

## Not in this change

Editing the dashboard from `/goal-settings` (JSON is enough for now), changing the audit dashboard, custom footer status text.
