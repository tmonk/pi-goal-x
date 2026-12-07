# Next: load almost nothing in a session with no goal

Tom's targets: warm load under 15ms, cold load 10x or better. Lazy-loading single modules cannot get there (PRODUCT.md). Only not loading the code at all can. This is the plan, with the numbers it rests on. No code for it is written yet, because a half-done split gains nothing and puts the tool list and the prompt cache at risk.

## Numbers

- Warm: about 0.35ms per file plus 0.02ms per KB, on top of about 1ms for any extension. A session's whole code (88 files, 663 KB) is about 49ms. The same code as one bundled file is about 20ms, so warm under 15ms means loading less code, not arranging it better.
- Cold (empty jiti cache): jiti compiles each file, about 1.5 to 3.5ms per KB (`JITI_DEBUG=1` shows it per file). 10x better than 1.5s needs under about 50 KB of source loaded at start.

## Design

One implementation, split by when it is needed.

Always loaded (the "light" set, budget about 50 KB and 12 files):
- `goal.ts`: registers the tools, commands and event hooks, and loads the engine when one of them is used.
- The tool definitions as plain data: name, description, guidelines, schema. The heavy modules spread the same objects into their own registration, so each definition exists once.
- The command table (id, description) and command routes, and the tool profile, which must stay byte-identical (a test compares `setActiveTools` calls with and without the shell).
- The goal-store check: any open goal files, and any `pi-goal-*` entries in the session branch.
- The RPC listener and the terminal-input listener, both of which only load the engine when they have something to do.

Loaded when a goal exists, or a command, tool or RPC request runs (the "engine"): `createGoalCore`, the scheduler, ledger, prompts, widgets, dialogs and every handler body.

A session with no goal, no draft and no goal entries stays light. Events that arrive while it is light are recorded for the current run only. When the engine loads (a goal appears, or a command or tool needs it) it runs `session_start` and then replays the recorded events in order, so its state is the one it would have had.

## Steps

1. Tool definitions as data in a light module; heavy tools spread them. Command descriptions into the command table. Event names into one typed list the engine must implement. No behavior change; the full suite passes.
2. The shell: `goal.ts` registers from those, loads the engine on first use, and loads it at `session_start` (no dormancy yet). Tests keep an eager path so `h.core` exists.
3. Dormancy: the store check, the light tool profile, RPC and input listeners, recording and replay.
4. Equivalence test: the same scripted sessions (no goal, goal by command, goal by tool in the middle of a run, a goal file appearing, `session_tree`, shutdown) run with and without dormancy must make the same calls on the host: tools, entries, messages, notifications, handler results.
5. Measure with `npm run bench:load` and add `session_start` time, warm and cold, so no cost is only moved.

The slim settings reader is the hard part of the 50 KB budget: `settings/schema.ts` and `goal-controls.ts` are about 35 KB together and the light set needs only the `commands`, `locale` and `disableTasks` keys.
