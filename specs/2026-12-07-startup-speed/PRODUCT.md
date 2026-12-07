# Faster startup

Issue #218: pi-goal-x is the slowest extension to load, about 110ms per start, because pi compiles the TypeScript sources with jiti. Tom asked for 100-1000x on startup and 2-5 orders of magnitude overall.

## What we measured

`npm run bench:load` starts a fresh node process, loads pi's own modules first (pi has them before any extension), then times pi's real extension loader on `extensions/goal.ts`. Container, Node 22, pi 1.4.0, nine runs per sample set:

| Case | Before | After |
| --- | --- | --- |
| Warm jiti cache, p50 | about 60ms | about 49ms |
| Cold jiti cache (first start after an install or update) | about 1.4-1.7s | about 1.1-1.5s |
| Files loaded at start | 106 | 88 |
| Source bytes loaded at start | 823 KB | 663 KB |

Runtime is not where the time goes. Every steady-state row in `bench:naf` is already under 1ms, except the hook work of a turn late in a very long session (about 6ms for 240 turns and 1,920 messages). Nothing there is worth changing for a 100x gain: it would take a negative number of milliseconds.

## Where the floor is

- An empty extension costs about 27ms in pi's loader. That is jiti itself, not us.
- Most of the rest is per-file cost: jiti reads, compiles and evaluates each file, so cost follows files and bytes. Running our module bodies is about 6ms.
- A single bundled file of our code loads in about 20ms warm. So warm load can go from 49ms down to about 20ms at most, around 2.5x, and only by giving up the plain source layout.
- A bundle does not help the cold case through pi: jiti still compiles a bundle it is given (1.1s for ours). Loading it natively would need pi's loader to cooperate. A CommonJS bundle also broke on pi's package aliases (`pi-ai/utils/retry`).

So 100-1000x is not reachable from this repo. The realistic range is 1.2x-2.5x warm.

## What we do

Load code only when it is used. The dashboard widget, the questionnaire and proposal dialogs, and the escape dialog are only needed once a goal is shown or a dialog opens, so a session with no goal no longer loads them. Nothing changes for the request, the tools or the commands, so the prompt cache is untouched.

Not done, on purpose: a precompiled `dist` (a build step and a second copy of the code, with no cold-start benefit through jiti), and splitting the command handlers (the saving is small next to the risk).
