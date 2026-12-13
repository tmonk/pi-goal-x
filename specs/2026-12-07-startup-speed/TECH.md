# How

## Shell and engine

- `goal.ts` registers renderers, command roots (`registerCommandRoots`), the seven tools (each `execute` forwards to the engine) and every event in `GOAL_EVENT_NAMES`. While the engine is not loaded an event goes to `whileLight`: `session_start` and `session_tree` check for goal work (`hasGoalWork`: an open goal file in `.pi/goals`, a `pi-goal*` entry in the session branch, or a goals folder setting) and load the engine if there is any, otherwise set the language and the tool profile and start listening for RPC and busy reports. Events of one agent run are recorded and replayed when the engine loads.
- `goal-engine.ts` builds the core and registers the handlers on a stand-in for the host, so the shell can call them. It checks that every name in `GOAL_EVENT_NAMES` has a handler. The command handlers (`goal-commands.ts`) and the core and task tools load on first use. The drafting tools load with them. A draft loads them when it starts or is restored (`core.loadTools`), so a proposal still shows its call in full before it runs.
- Tests build the engine at once (`tests/support/eager-goal-extension.ts`); `tests/goal-lazy-startup.test.ts` runs the same scripted sessions through the lazy path and the eager path and compares what the host saw (tools, entries, messages, notifications, handler results), including a goal created by a tool in the middle of a run, a goal file that appears, a command and an RPC request. It also checks the startup settings against the full settings.

## Light modules

`goal-startup.ts` (names, event list, tool profile, RPC listener, the startup settings), `goal-command-table.ts`, `goal-tool-defs.ts`, `i18n/index.ts`. `goal-render.ts` holds the tool result renderer; the shell only uses it once the engine is loaded. `tests/goal-runtime-speed.test.ts` keeps the start-up graph under 50 KB and without the engine.

## Measuring

`npm run bench:load [-- --cold]` and `npm run bench:goal [-- --cold]` (see PRODUCT.md). `--cold` turns the jiti file cache off. Not part of the `bench:naf` gate, because that gate classifies rows against 10x targets and these have a floor outside our code.
