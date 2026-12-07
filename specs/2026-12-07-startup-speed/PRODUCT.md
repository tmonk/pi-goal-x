# Faster startup

Issue #218: pi-goal-x was the slowest extension to load, about 110ms per start, because pi compiles the TypeScript sources with jiti. Tom asked for 100-1000x on startup and a 10x or better cold start.

## What we measured

`npm run bench:load` starts a fresh node process, loads pi's own modules first, then times pi's real extension loader on `extensions/goal.ts`, then runs `session_start` in a project with no goal. `npm run bench:goal` does the same for a project with a goal and also times the first request and one turn of hooks. Container, Node 22, pi 1.4.0, p50 of fresh processes:

| Case | Before | After |
| --- | --- | --- |
| Load, warm jiti cache | about 59ms | about 8ms |
| Load, cold jiti cache (first start after an install or update) | about 1.5s | about 0.15-0.18s |
| `session_start`, no goal | about 40ms (the engine loaded) | about 1ms |
| Files / source loaded at start | 106 / 823 KB | 6 / about 45 KB |
| With a goal: `session_start` (loads the engine), warm | about 73ms | about 70ms |
| With a goal: `session_start`, cold | about 1.2s | about 1.0s |
| With a goal: first request, one turn of hooks | about 4ms each | about 4ms each |

With a goal, `session_start` run a second time, with the code loaded, takes about 3ms. The rest is loading 85 files, which is bounded by jiti (about 0.35ms per file and 0.02ms per KB warm, about 3ms per KB cold), not by what our code does. 100x there would need the code not to load at all; see NEXT.md for what could still go.

## What we did

One implementation, split by when it is needed. Nothing is generated or copied.

- `goal.ts` is a shell. It registers the tools, commands and event hooks, then loads the engine (`goal-engine.ts`: the core, services, scheduler, ledger, prompts, handlers) when a goal exists, or when a command, tool or host RPC request needs it.
- Tool definitions (`goal-tool-defs.ts`), the command table and its descriptions (`goal-command-table.ts`) and the startup settings (`goal-startup.ts`) are plain data in light modules. The engine's tool and command files use the same objects, so each definition exists once.
- A session with no goal, no goal entry in its session and no goals folder setting stays light. The shell sets the tool profile and listens for host RPC requests and busy reports. Events of the current run are recorded; when the engine loads in the middle of a run it runs `session_start` and replays them, so its state is the one it would have had.
- Nothing changes in the request: the registered tools, descriptions, schemas and commands are the same as before, and the tool profile is set at `session_start` as before.
