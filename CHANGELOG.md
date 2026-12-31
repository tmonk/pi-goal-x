# Changelog

All notable changes to pi-goal-x are documented here.

## [Unreleased]

## [0.40.0] — 2026-12-31

### Added

- Works with the new Pi Roam plugin, `pi-goal-x-roam` (released separately, see `roam/`). A chat and its goal are the same in pi and in Roam: what is said in one shows in the other, also while pi is left open. While pi is working in a chat, Roam only answers there.
- An unfinished `/goal` or `/sisyphus` draft is kept in the project. `/goal` with no topic offers to continue it, from any session.
- `docs/agents.md`: how to drive pi-goal-x from a script or another AI.
- RPC and JSON runs get a `pi-goal-state` entry with the goal's status and whether another turn is coming. Nothing is sent to the model.

### Changed

- `/goal-settings` is simpler. Settings are grouped as Planning, Completion check, When to pause, Help when blocked, and Focus and reminders, with plain names and on/off switches. Rarer ones are under "Show advanced settings". `showAutonomousRuns` and `stallTimeoutMinutes` are now set in the settings file only. Settings files are unchanged.
- A goal that stopped mid-step now says "Stopped mid-step" and to check what the last step did before `/goal-resume`.
- A running audit's panel says to keep pi open until it ends.
- `/goal-clear` while the agent is working stops the turn, as `/goal-unfocus` does.
- `pi -p` and `--mode json -p` now keep running until the goal stops, say how it ended and exit with a matching code. Before, `/goal-direct` created the goal and exited without doing any work.
- Goal commands show their messages in `-p` and JSON runs.
- In the terminal, "Clear goal?" starts on "Keep goal".
- `/goal-resume` on a goal that another session is running now keeps its wait and the runs it has used. Resume again to drop the wait and renew.

### Fixed

- The prompt cache notice is shorter, and is no longer a warning when nothing pi-goal-x sends had changed.
- A goal's "=== Goal ===" draft heading is no longer written into new goals, and no longer shows in status lines.
- After answering a draft question, the tool result showed "No goal is set".
- `/goal-settings` showed "(default) (default)" beside the autonomous run allowance.
- On `mistral-bridge`, as on `claude-bridge`, no request ends with goal text the next one drops, so the prompt cache holds. Reported and checked by @gr00v1n (#324).
- Writing to a goal that is already paused no longer records another "paused" event or runs `goal_paused` hooks and sinks again. Reported by @gr00v1n (#325).
- A blocked report no longer fails when the Oracle sends its expected evidence as a sentence instead of a list.
- A verify command on its own line, outside the `Verification contract:` line, now runs. Before, it was silently skipped.
- Pausing a goal now stops a running audit. Before, it kept calling the model and could still record a verdict.
- With shell hooks or a sink set, `/goal-resume` could end pi with "Cannot access 'pending' before initialization".

## [0.39.6] — 2026-12-22

### Changed

- The task list now keeps the current task in the middle, with what was just done above it and what comes next below. It used to end on the last finished task, which could hide the current one.
- A current subtask shows under its parent task instead of on a separate row above the list.
- Blocked and paused goals say how to continue (`/goal-resume`). A long blocker wraps instead of being cut, and the expanded view shows it too.
- The expanded view shrinks to fit a short terminal, shows the scroll keys when the list is longer than the window, and drops the "Current task" block when it only repeated the highlighted row.

### Fixed

- A cut-off title left a gap in the panel's shading.
- The task-list confirmation cut off long tasks and contracts. They now wrap, and the draft confirmation keeps wrapped lines indented with each contract on its own line.
- An objective with its own `## Progress` heading was cut off there, and the rest was lost at the next save.
- A goal file edited by hand, or replaced by `git pull` or a copy, while pi was closed was not seen when the goal was opened again: the old text overwrote a hand edit, or every change was refused as a conflict.
- A model that copied a task from `get_goal` back into `set_goal_tasks` silently dropped its verification contract, because the two named the field differently.
- After a crash left half a line in the event ledger, the next event was lost with it.
- `pi-goal-x-recover` did nothing when run as an installed command.
- Pausing while the blocker Oracle was thinking could end with the goal marked blocked. Stopping the turn now stops the Oracle too.
- Stopping a turn from RPC or another extension did not stop the completion audit, and the goal could still complete.
- A provider error during the audit was recorded as the auditor rejecting the work. It is now recorded as an audit error, and the Oracle reports a provider error.
- After `/goal-focus` away from a goal and back, it showed as active but never continued.
- Escape during a verify command said the goal remained active when it was paused.

## [0.39.5] — 2026-12-22

### Fixed

- With two pi sessions in one project, the event ledger's checkpoint could skip the other session's events for good, so later sessions did not see them.
- A goal file that arrived from outside (a `git pull` or a copy) could stay hidden from new sessions after any goal was saved.
- A verify command named by both the goal and the `verify` setting ran twice. It now runs once.

## [0.39.4] — 2026-12-21

### Fixed

- A one-shot `pi -p` run with `hooks` or `sinks` set crashed with "This extension ctx is stale" and exit code 1. Events now use the project folder read at session start.
- Events still being sent when pi exits were lost. Shutdown now waits for them, up to five seconds for a slow webhook or `onEvent`.
- Escape did not stop a running verify command, so you had to wait for it to end (up to five minutes each). It does now, and the goal stays active.

## [0.39.3] — 2026-12-21

Includes #284.

### Fixed

- The `dashboard` look settings (`style`, `pill`, `bar`, `times`, `spacing`, `colors`, `markers`) were read from the settings files but dropped when they were resolved, so they had no effect. They now apply. `colors` and `markers` merge key by key across global, project and profile settings. Reported by @gr00v1n (#283).

## [0.39.2] — 2026-12-21

### Changed

- README: the "Examples" heading is now "Examples of extensibility", so it is clear what the examples are for.

## [0.39.1] — 2026-12-21

Includes #280.

### Added

- `dashboard` look settings: `style` (`panel`, `box` for box lines, `plain`), `pill`, `bar`, `times`, `spacing`, `colors` (theme names or `#rrggbb`) and `markers`. See `docs/customising.md`. Display only; the request is unchanged.

### Changed

- The look settings reuse their wrapped theme while the settings object is unchanged, so a redraw does no extra work.

## [0.39.0] — 2026-12-21

Includes #275, #276 and #277.

### Changed

- The dashboard is now a calm shaded panel with per-task times, replacing the earlier bordered layout.

### Fixed

- Tests: the fake provider in the print-mode e2e tests now closes connections, which fixes a flaky `Connection error: other side closed`.

### Docs

- README: examples with images.

### Changed

- The dashboard is now a calm shaded panel with a status-coloured left edge instead of a box. The status is a pill, the task list has a time column (`12s`, `4m05s`, `1h02m`), the progress bar is slim, and the footer shrinks its hints to fit. It adapts at every width. The audit card uses the same panel.
- The compact view no longer shows the goal file path (still in the expanded view). With `maxTaskRows: 0` only the current task stays in the list.

## [0.38.1] — 2026-12-21

Includes #272.

### Added

- Docs: four more example modules (`protect-paths`, `changelog-required`, `checkpoint-refs`, `audit-needs-tests`) and `docs/examples/real-world-setups.md` with whole setups and task templates. Every example is now tested.

## [0.38.0] — 2026-12-21

Includes #269 and #270.

### Added

- Extensibility (see `docs/customising.md` and `docs/examples/`). Nothing changes unless you set it, nothing adds a command or a tool, and the request and the tool definitions stay the same.
  - Module hooks that decide: `beforeComplete` (block, add a note, or approve without a model audit), `beforeTaskStart`, and `onAuditResult` (can only make a verdict stricter). `onEvent` also gets the goal. `module` can be a list of up to 8 files.
  - `verify` setting: commands that must pass before a completion is audited. A project list runs after you trust it.
  - `hooks` setting (global file only): a shell command per goal event.
  - `profiles` and `profile` settings, switched with `/goal-settings profile <name>` or the new row in `/goal-settings`.
  - `schedule` setting: `quietHours` holds a goal instead of pausing it, and `pauseAtBudgetPercent` pauses a goal at a share of its token budget.
  - `sinks` setting (global file only): one log file for every project, a webhook, and a markdown note per finished goal.
  - Task templates: `/goal #name ...` drafts with a markdown file from `.pi/goal-templates/` or `~/.pi/agent/goal-templates/`.
  - `docs/examples/` has working recipes; `goal-module.mjs` is now `minimal-dashboard.mjs`.

## [0.37.1] — 2026-12-19

Includes #267.
### Changed

- The customising settings have limits and checks: `maxTaskRows` is 0 to 100, `texts` entries are one line of at most 500 characters (500 entries at most), `instructions` may not contain `[PI GOAL` markers or approval tags, and `$schema` is kept when `/goal-settings` saves. A module gets copies of the goal and event data and can draw at most 50 rows. Odd `texts` keys such as `constructor` are plain keys.

## [0.37.0] — 2026-12-18

Includes #265 (fixes #264).

### Added

- Customising, for #264 (see `docs/customising.md`). Nothing changes unless you set it, and nothing adds a command or a tool.
  - `dashboard` setting: `mode: "line"` for a one-row dashboard, `borders: false`, `maxTaskRows`, `hideCompleted`, and `rows` to hide single rows.
  - `texts` setting: your own wording for any text shown in the terminal.
  - `instructions` setting: extra text for the agent (`goal`), the completion auditor (`auditor`) and guided drafts (`draft`).
  - `module` setting (global file only): your own JavaScript file with `dashboard(model, ctx)` and `onEvent(event)`. A broken file falls back to the built-in behaviour and shows in `/goal-status`.
  - Every goal event is now emitted on Pi's event bus as `pi-goal:event:v1`.
  - `docs/settings.schema.json` gives editors and agents the exact setting names and types.

## [0.36.4] — 2026-12-14

Includes #253, #254, #255, #257, #258, #259, #260, #261 and #262.

### Fixed

- A task list that disappears under the same goal policy (every task removed, or tasks turned off) no longer restarts the retained goal blocks, which cost one full prompt. A line saying there is no task list is added instead.
- On Pi's Codex provider (`openai-codex-responses`), the goal text no longer ends a request with text the next request drops. Codex continues over its WebSocket only while a request starts with the last request and its reply, so every request-only line (run counts, the one-time token-budget wrap-up, the "latest policy applies" note) made the next one send the whole prompt again. It now uses the same layout as pi-claude-bridge: nothing at the end, notes kept with the task list. This also closes two gaps there: the policy-recency note after a pause or resume, and the budget wrap-up reminder, both still ended the request. The live usage and run-count lines are not sent on Codex. Reported by @caioniehues (#256).
- Goal tool results keep a short summary of the goal (status, usage, a 200-character objective) instead of a copy of the whole record, which was about 22 KiB for a 50-task goal on every call and filled the session file. The goal itself is unchanged and still lives in its file. Reported by @caioniehues (#256).

### Changed
- The real-pi print-mode, real-flow, stale-dispatch and tool-input end-to-end files run their tests side by side (print mode 5.6 s to 1.8 s). The random SDK walks now also cover a walk that reaches the limit of twelve retained policy blocks, where the one-time drop is allowed only when the extension itself reports it. A hunt over 192 more seeds on each of five APIs found no extension bug.
- The end-to-end suite runs in 33 s instead of 45 s. The codemode cases share a few worker processes (13.8 s to 5.6 s), the Pi RPC tests wait for pi's own answer instead of sleeping, and the child-fork fixture no longer holds every request for 6.5 s (session safety 7.9 s to 4.6 s).

- The cache and prompt-prefix tests are much cheaper per walk, so far more seeds run in less time. The real-SDK walks no longer sleep (they wait for the session's own timers to finish), keep their files in memory-backed storage, and run many seeds per process; the in-process provider walks are spread over all cores. The e2e prefix suite now runs 40 real-session walks (8 on each of five APIs, 45 steps) (the whole file, with its other workers, takes about 10 seconds instead of 23), and the provider walks run 32 seeds instead of 8. Test-only.
- The cache tests now also run Pi's Codex provider over its real WebSocket against a local server that speaks the protocol (no network, account or credit), and a scripted completion auditor that runs multi-step tool loops on the OpenAI-style, Anthropic and Codex APIs. Both were clean, so nothing in the request changes.
- The cache tests now check every API Pi can send a request with against its caching rule: a prefix cache may drop the request-only last message, a continuation (Pi's Codex provider, pi-claude-bridge) must keep the whole request before. A new test fails when Pi adds an API, or starts sending a continuation id, that is not classified yet. A real-SDK walk runs the Codex provider against a local server and covers token-budget wrap-ups, stall notes and auditor-enabled sessions. Test-only; nothing in the request changes beyond the entry above.
- Dev tooling and CI are on the latest versions: dev `typebox` 1.4.9 (peer range unchanged, since Pi 1.10 itself ships 1.3), and the pinned `undici`, `minimatch` and `brace-expansion` overrides. GitHub Actions are on their current major versions. Nothing in the request changes, so the prompt cache is unaffected. The dist build still takes `typebox` from the host.
- Linting moved from ESLint to Oxlint, with the same rules. That drops `typescript-eslint`, which does not support TypeScript 7, so the project is now on TypeScript 7. The type check takes about 2.5 seconds instead of 10, and lint about 0.3 seconds instead of 5.

## [0.36.3] — 2026-12-14

Includes #250 and #251.

### Fixed

- The completion auditor's report is now drawn as Markdown (bold, lists, tables, code) instead of raw text, and the closing `<approved/>` or `<disapproved/>` marker is no longer shown. The marker still decides the verdict, and the stored report is unchanged. Reported by @joyearnaud (#249).

### Changed

- Tests and the dev dependency now run on Pi 1.10.0 (was 1.4.0); the peer range is unchanged (`>=1.4.0 <2.0.0`). Tool schemas now come from `typebox` (which Pi provides to extensions) with a local `StringEnum`, because Pi 1.10 no longer exports `Type` from `@earendil-works/pi-ai`. The schemas are byte for byte the same, so the request and the cache are unchanged. The compiled package now takes `typebox` from Pi too (one copy, as for the other Pi packages).
- Tests that wait for lazily loaded dialogs and widgets now wait by the clock instead of by a fixed number of event-loop ticks, so they no longer fail on a slow or cold machine (they failed against Pi 1.10.0).

## [0.36.2] — 2026-12-13

Includes #239, #241, #242, #243, #244, #245 and #246.

### Changed

- Starting pi with a goal is faster: the drafting tools, the draft prompts and the Oracle load only when a draft starts or is restored, or when the Oracle runs. The engine loads 75 files instead of 84 (519 KB instead of 594 KB); `session_start` with a goal takes about 68ms instead of 85ms once warm, and about 1.0s instead of 1.1s on the first start after an install. The request, the tools and the cache are unchanged.

### Fixed

- `pi -p "/goal <topic>"` (and `/goal-tweak`) no longer ends with a "ctx is stale" error and no goal. A one-shot run now waits for the draft turn to finish, and the proposal confirms itself because there is no user to ask.
- In print and JSON mode (`pi -p`), `set_goal_tasks` (and the draft and tweak confirmations) no longer end the run either. There is no auto-continue there, so the run stopped after the tool call. Interactive sessions are unchanged.
- In print and JSON mode (`pi -p`), `create_goal` no longer ends the run. There is no auto-continue there, so the run stopped with no output and the rest of the prompt was dropped. The model now carries on in the same turn. Interactive sessions are unchanged. Reported by @subashc2023 (#238).

## [0.36.1] — 2026-12-08

Includes #233, #234, #235 and #236.

### Fixed

- A verify command that times out is now killed, so it no longer keeps running in the background.

### Changed

- Tests and CI run faster: slow tests were sped up, the test parts are balanced, the prefix tests and the controls walkthrough run their cases side by side, and the compile step now happens only at release.

## [0.36.0] — 2026-12-07

Includes #227.

### Changed

- Starting pi is much faster. A session with no goal loads only a small shell that registers the same tools, commands and event hooks as before; the code that works on a goal loads when a goal exists or a command or tool runs. The published package now also carries the extension compiled to plain JavaScript (`dist/`, built when the package is packed), so pi no longer transpiles about 600 KB of TypeScript on the first start after an install. In our measurements, loading with a warm cache went from about 59ms to about 6ms, and the first start after an install from about 1.5s to about 35ms. `session_start` in a project with a goal went from about 70ms warm and 1s cold to about 30ms either way; with no goal it costs about 1ms. A git checkout has no `dist/` and runs the TypeScript as before. The tool list and the request are unchanged, so the prompt cache is untouched. Reported by @4shadowed (#218). Run `npm run bench:load` and `npm run bench:goal` (add `-- --cold` for a first start) to measure.

## [0.35.7] — 2026-12-07

Includes #222.

### Fixed

- A `/goal-tweak` draft stayed open after you focused another goal, and held back that goal's continuation. Focusing another goal now ends a tweak draft about the first.
- `/goal-resume`, "Resume paused goal?" on session start, and a confirmed `/goal-tweak` that revives a paused goal showed the goal as running but sent no turn when an old tweak draft was still open (a draft is restored with the session). The draft now ends first. Reported and fixed first by @yanhuojiyusheng (#219, #220).

### Added

- A prompt cache warning is now also written to the goal ledger and shown in the activity feed (`goal_cache_warning`, with the hit rate and token counts), so you can see afterwards when the cache broke. The toast alone was gone once it scrolled away. Reported by @whiletrue57 (#221), who also proposed the approach.

## [0.35.6] — 2026-12-03

Includes #214 and #215.

### Fixed

- On `claude-bridge` (pi-claude-bridge), every request ended with a goal text that the next request dropped. The bridge keeps everything it is sent, so it could not extend its session and cached the whole prompt again on every request (78k to 106k tokens in the report). On providers that replay history, the usage and context lines and the idle pacing line are no longer sent, and the other notes (run count, waits, stalls, reminders after compaction) go with the task list, which is only added when it changes. Reported by @paxcalpt (#213), who also proposed the approach.

## [0.35.5] — 2026-11-30

Includes #207 to #211.

### Fixed

- The token budget and `tokensUsed` missed the last request of a goal: the turn that completes, pauses or blocks the goal was dropped because the goal was no longer active when the turn ended. It also never counted the completion auditor or the Blocker Oracle, so a goal with an audit used more tokens than it showed. Both are now counted, including rejected, interrupted and failed audits. Reported by @Djony21x (#203).
- The auditor and the Blocker Oracle now shut down the extensions they start (`auditorProjectResources`, `oracle.projectResources`) before disposing the child session, as Pi does for its own sessions. Before, a watcher or timer in such an extension could stay alive and fail later with a stale-context error. Reported by @Djony21x (#205).
- The goal confirmation dialog showed only the first task when its contract wrapped onto a second line, and hid later tasks without saying so. The task list now stays whole, and when the terminal is too short for it the dialog says how many lines are left out. Reported by @Djony21x (#204).

- Goal blocks restarted on every request when another extension added a note at the end of each request and dropped it from the next one (pi-lens does this on providers where it does not keep its findings). The notes have no time stamp, so we took the end of history to have been rewritten and moved the blocks to the end each time, which loses the cache from the first block on. Blocks now stay before such notes, and move up to where the notes start if they were placed after one. Found by running pi-lens against a mock provider (#187).

- After a reload, the old extension kept answering host RPC requests beside the new one (Pi keeps one event bus across reloads). A host could get "unavailable" from the old extension, or two replies to one action. Each session now answers only while it is open.
- Terminal lines wider than the terminal: the audit progress and result widgets, the "no goal focused" panel, the "… +N more" rows of the question dialog, and the task list confirmation box could draw past the edge in a narrow terminal, and the confirmation box threw at one column. All are cut to the terminal width now.
- Old checkpoint messages for a blocked or budget-limited goal showed their status as "unknown".

### Changed

- The auditor code is loaded when an audit or Oracle consultation first runs, not at startup. This keeps the startup size under its limit and changes nothing else.

### Added

- Host RPC now reaches everything: `action` `command` runs any slash command by id, `settings.set` and `settings.unset` change settings with the same checks and effects as `/goal-settings`, and a new `settings` method reads them. Hosts that run Pi as a process can now do all that a terminal user can. Nothing is added to any request.
- Tests for the classes of bug behind #203, #204 and #205: the real auditor and Oracle run through the real SDK (every request counted, every child extension shut down), the lifecycle fuzz now checks token counts, host RPC replies and dashboard widths after every step, and a render fuzz draws every dashboard and dialog at random terminal sizes. The heavy scale-ups are opt-in (`FUZZ_TO`, `RENDER_FUZZ_TO`); the default run stays fast.
- Host RPC: a host that runs Pi as a process (a web app, an editor, a workspace tool) can now show the goal dashboard and control it over Pi's event bus. `snapshot` returns the same model the terminal dashboard draws; `action` runs pause, resume, refresh, the auditor on or off, abort audit, focus and complete task through the existing code paths, with the existing task rules. It adds nothing to a request, tool or prompt, and loads on the first request. See `docs/host-rpc.md`. Based on the idea and wire format of #206 by @YsDirector, who built the first version and checked it against a real host; the code is new.
- `/goal-status verbose` and the cache-drop warning now also say whether the start of the request stayed the same between requests, and if not, what changed first: the tool list, the system prompt, or an earlier message. A miss caused by another extension (for example one that changes tools or edits history) can now be told apart from one caused by us. It only reads the request, so it adds nothing to it (#187).

## [0.35.4] — 2026-11-28

Includes #188 to #194 (prompt cache fixes for #187) and #197.

### Fixed

- `auditorProjectResources` and `oracle.projectResources` did not load anything: the option we passed is not part of the Pi SDK, so the child session fell back to an empty settings manager and never found the packages registered in `settings.json`. A permission extension therefore never applied to the auditor or the Oracle. They now load the same packages and extensions as the main session and start them. The default (off) is unchanged and still loads no extensions; the docs now say plainly that this is not a sandbox. Reported by @Djony21x (#196).
- A restart or `/resume` could miss the saved goal blocks, or mix them with older ones, in three cases: blocks dropped and added again at the same place on a different history, a restart that could not restore followed by new blocks, and a note added to a message by another extension. Found by a new random test; the saved blocks are also about a third of the size they were.
- Another extension that edits the newest message on every request (to add a time stamp, for example) made the goal blocks jump to the end of the conversation each time. The cache was lost from the first goal block on, so a long conversation missed almost entirely on every request while a goal was active. A message that is the same message with new text now leaves the blocks where they are. Many edited messages at once, or a different message in the same place, still count as a rewrite.
- `/goal-status verbose` and the cache-drop warning now say when the goal blocks were last restarted and why, so a cache problem can be traced to its cause.
- Pause and resume cycles no longer reset the prompt cache every sixth time. Each cycle repeated the full policy block, and at 12 blocks the retained blocks were dropped, so the whole conversation went uncached once. A policy that returns to an earlier text now adds a one-line pointer to the block already in history.
- A `/reload` no longer drops the retained goal blocks. The next request keeps the cached prefix when the conversation is unchanged.
- A process restart or `/resume` no longer drops the retained goal blocks. They are saved in the session file and checked against the history before reuse.
- Switching straight to another goal, or changing a goal's objective, verification contract or sisyphus mode, no longer resets the prompt cache. The new policy block and task list are added at the end.
- Ending a goal no longer makes the next request a full prompt-cache miss. The goal blocks already sent used to be dropped when the goal completed, which moved everything after them. They now stay, and one short block says no goal is active. The same goes for an open goal draft (the goal is put on hold), a stale checkpoint and a pool of unfocused goals. Starting a new goal after one ended no longer resets them either (#187).
- A message that could not be copied for the history check (a class instance in a tool result, for example) made every request look rewritten and reset the goal blocks each time. It is now compared by a hash of its JSON.
- A host that gives no session id now gets the same retained blocks as one that does, keyed by its session object. Before, nothing was kept and each request broke the prefix.
- The busiest session is no longer the first one dropped when many session and model combinations have been seen.
- Starting another session in the same process (an SDK host with two sessions, for example) wiped the first session's retained goal blocks, so its next request lost the cache from the first block on. A start now forgets only its own conversation.
- A restart, `/resume` or `/tree` move rewrote every saved goal block into the session file even when nothing had changed (up to about 24 KiB each time). Restoring now keeps what is live, so only real changes are saved.
- After a stale checkpoint or an unfocused reminder, a switch to a goal without tasks left the old goal's task list as the only one in history. It is now voided like a direct switch.
- The `[PI GOAL RESTORED]` pointer named a policy only by its first line, which every policy of one goal shares, so after a tweak it could point at the outdated block. It now names the block by number.
- Opening a goal draft while a goal was active (or hiding the unfocused reminder) dropped every retained block and lost the cache. The blocks now stay and a `[PI GOAL ON HOLD]` block says to set them aside, as the docs already said.
- A session pushed out of the tracked set no longer keeps its saved-state record, so its next start writes a full, clean set.
- Tests: `tests/support/mock-anthropic-cache.mjs` models Anthropic's cache (breakpoints, 20-block lookback, 1024-token minimum, 5-minute and 1-hour lifetimes, hits renewing them) and reports `cache_read_input_tokens` and `cache_creation_input_tokens`. Real SDK sessions run against it, in random walks, and assert that what one request cached the next one reads.
- A failed save (a full disk, say) could leave the session file out of step with what was live: later saves built on a gap, and a restart brought back blocks that had been dropped or missed ones that were current. The next save now starts over with a reset.
- Damaged session entries (a wrong type, a reordered block) could throw while restoring or put a block inside a tool batch. They are now skipped, and blocks saved out of order are not restored.
- Tests: long random walks through models of OpenAI, Gemini, DeepSeek, xAI, Bedrock and OpenRouter caching as well as Anthropic's, with shrinking to the shortest failing list, plus random walks of the goal tools and commands. See `docs/prompt-caching.md`.

## [0.35.3] — 2026-11-26

Includes #183 and #185.

### Added

- A goal that goes four automatic turns in a row without a tool call is now paused, with the reason shown. Before, a reply like "Standing by" was followed by another full request, again and again, until a run limit stopped it. Any tool call resets the count. Change it with `maxIdleTurns` (`0` turns it off). It stays off for people who turned on slow repeated idle replies.
- Other extensions can hold continuation while background work runs, by sending `pi-goal:busy` with a job count. No turns are queued while jobs run, and one goes out when they finish, or after 60 minutes if a job never reports back. See `docs/advanced-usage.md` (#124).
- A verification contract can name a command, such as ``Verify command: `npm test` ``. It runs before the auditor. If it fails, the completion is rejected without an audit; if it passes, the auditor gets its output. A command only runs after you have confirmed it in a draft, a tweak or `/goal-direct`, and the trust list is kept in your Pi agent folder, not the project.
- Optional audit limits, both off by default: `auditorTimeoutMinutes` and `auditorMaxToolCalls`. An audit that goes past either is stopped without a verdict, and the goal stays open.
- `/goal-status verbose` shows how much of the prompt the provider read from its cache, and a warning appears if hits fall to nearly zero twice in a row after working well.
- `maxGoalMinutes` pauses a goal after that many minutes of active time.
- `draftStyle: "propose"` makes `/goal` and `/sisyphus` draft at once and list their assumptions, instead of asking questions first (#120).

### Changed

- The `Goal snapshot: …` usage line is only sent to the model when the goal has a token budget or `showContextUsage` is on. It changed on every request and could be read as context running out (#76). The goal policy block loses one sentence when there is no budget, so the first request after upgrading is uncached for that block.
- After compaction, the resync text lists the evidence of the five most recently completed tasks, so what the agent already found out is not lost.
- The draft prompt tells the agent about the verify command.

### Removed

- The `PI_GOAL_PROMPT_PROFILE=legacy-v1` fallback. It was meant to last one minor release.

### Fixed

- Saving a setting now waits up to 5 seconds for the settings lock instead of 1. On a busy machine a second writer could time out with "Timed out acquiring the settings lock" (seen as a flaky test in CI, noted by @selimerunkut on #184).

## [0.35.2] — 2026-11-26

Includes #179 to #181.

### Fixed

- `/goal-refresh` now picks up a goal file that was edited in place. It used to report "no changes" and keep serving the old copy, most visibly with a shared goals folder (#178, thanks to @selimerunkut). It also lists goals whose revision changed.
- A phase whose subtasks have all ended is now named in the task list, so the agent closes it instead of moving on to the next phase (#176, thanks to @yanhuojiyusheng for the report and PR #177).
- Turning the auditor off in the global settings file (or by environment) now skips the audit. Completion only looked at the project file, so the audit still ran. The "audit started" message and ledger entry also show the auditor model you actually configured.
- `/goal-refresh` now notices a change to the global settings file instead of saying "no changes".
- A skipped Sisyphus step now counts as done, so the "step N of M" display moves on to the next step.

### Changed

- Goal turns are faster and gentler on slow disks, with no change to prompts or behavior. Checking the history on every request no longer gets slower as a session grows (a goal turn at 2.8 MiB of history went from 32 ms to 7 ms). A turn saves the goal file once instead of twice, so file operations per turn fall from 44 to 22. Locks and goal writes skip needless folder checks. `/goal-settings`, `/goal-status` and `/goal-recovery` load when first used. Prompt-cache results are identical.

## [0.35.1] — 2026-11-24

Includes #161.

### Changed

- Prompt caching is tighter. A pause, resume, or change to limits or settings no longer resets the cached prompt: the new goal policy is appended and marked as the one that applies. The task list no longer resets every 32 changes. Usage, run counts, waits and one-shot reminders now go at the end of each request and are never kept, so they cannot go stale. In simulated sessions uncached input tokens fall by 23% to 41%. Thanks to @xulongwu4 for the report and @chem for the analysis (#108).

## [0.35.0] — 2026-11-24

Includes #140 to #159.

### Added

- Text shown in the host UI (notices, dialogs, status line, dashboard, command descriptions, settings report) can now be translated. English stays the default and reads the same. Choose a language with the `locale` setting or `PI_GOAL_LOCALE`; see `specs/2026-11-24-localisation/TECH.md` for adding one. No translations are included yet. Credit to @xiaoliu10 for raising it (#119).

### Changed

- The Escape-during-audit dialog and the task list confirmation share one dialog. Their footers no longer run past the border on a narrow terminal, and a host that cannot show the Escape dialog now keeps the goal working instead of failing.
- Internal restructuring with no user-facing change: the goal state is split into session state, focus, lifecycle, progress, watch and view services, and the questionnaire, ledger, settings menu, task tools and drafting tools are split into smaller modules. The architecture and agent flow docs match the new layout.
- Internal cleanup with no other behavior change: settings resolve from one table, production code that only tests used is gone, helpers used by one module are no longer exported, and test suites are named after what they cover.

## [0.34.2] — 2026-11-24

Includes #136 and #137.

### Added

- `/goal-resume <text>` sends the text to the agent. Before, it was dropped silently. Thanks @TheNumberOne (#96).

### Removed

- The undocumented `PI_GOAL_DEBUG` keybindings, debug panel and mock audit.

### Changed

- The goal tool list no longer changes with goal status, focus or drafting, so these no longer throw away the provider's prompt cache. The drafting tools are always listed; the goal tools are blocked during a draft instead of hidden. Only `disableTasks` changes the list. Thanks @quantforge-br and @wuhaoyujerry (#126, #134).
- The drafting tools are smaller, since every request now carries them. `goal_question` is merged into `goal_questionnaire`, which takes one or more questions. `propose_goal_draft` no longer takes `sisyphus`; the draft already knows its mode, and an old call that sends it still works. Drafting rules moved from tool guidance in the system prompt into the draft prompt.
- Task updates no longer reset the cached prompt. The task list now sits in the goal snapshot next to usage and runs (#108). Thanks @xulongwu4.
- With open goals but none focused, the reminder no longer tells the agent to stop work. It says goal tracking is off and the agent should do what the user asks (#135, #129).
- A goal that a provider error has stopped is paused with the error as the reason, instead of showing as running with nothing scheduled. The same applies when a configured recovery limit runs out. HTTP 499 now gets the normal outage retry (#125).
- Internal cleanup with no behavior change: remove unused code, share one file lock and one atomic writer across goal files, ledger checkpoints and settings, rename modules after what they hold, share one test host, enforce unused-symbol and tab-indentation checks, and move superseded design documents out of `docs/` and the npm package.

### Fixed

- During a guided draft, the agent no longer sees the goal block that asks for `update_goal`, or the unfocused reminder, and no automatic continuations run. Thanks @LightYourJourney (#130, #129, #131).
- On resume, the "which goal" and "resume paused goal" questions are asked only in the terminal. Over RPC they stalled `session_start`. Thanks @yilmazff (#132, #133).
- `update_goal_task` works with Google models. Its schema no longer has an empty enum value; a blank `status` is still accepted. Thanks @Kyou12138 (#128).
- The drafting prompt says the goal's sections go inside `objective`, so models stop passing them as separate arguments. Thanks @SamYue1 (#122, #121).
- Settings writes no longer leak a file descriptor when syncing the settings directory, and keep the file's permissions under a stricter umask.
- The test runner starts on Windows (`--import` is passed as a file URL).

## [0.34.1] — 2026-10-27

Includes #118.

### Fixed

- Complete session cleanup after Pi invalidates a context, keep outgoing writes in their original project, and settle interrupted completion audits once against the audited goal. A newer unfinished audit no longer shows an older verdict (#113, #109).
- Accept provider-filled empty `update_goal` arguments and payload-free ready filler alongside lifecycle status. Report real field conflicts as tool errors before flushing pending work (#115, #117).
- Exclude skipped tasks from pending counts so complete-and-skipped task trees can reach the independent completion auditor (#110, #111).
- Leave every Goal shortcut to a focused Pi dialog or foreign capturing overlay, including Escape and remapped pause keys (#114, #116).

### Changed

- Hide context-window occupancy in new goal prompt snapshots by default. Enable `showContextUsage` in `/goal-settings` to display it; accounting, budgets, compaction and retained prompt prefixes keep their existing behavior (#112).

## [0.34.0] — 2026-10-24

Includes #107.

### Changed

- Require Pi 1.4 or newer (1.x) and Node 22.19 or newer. Use native prompt preparation and remove older-host compatibility checks.

### Fixed

- Reject stale goal checkpoints without pausing or changing the replacement goal; valid saved work can continue after rejection (#104).
- Preserve Pi's system prompt and tool deltas from the first request, including across goal context filtering, model changes and compaction (#97).
- Accept matching redundant task arguments and empty optional task IDs; reject conflicting fields and malformed batches without partial changes (#91, #92).
- Retry brief Windows sharing failures during atomic file replacement, with bounded delays and cleanup of failed temporary writes (#94).

## [0.33.0] — 2026-10-24

Includes #105 and #106.

### Added

- A Controls screen in `/goal-settings` for command names and aliases, every public goal shortcut, goal-dialog keys and project/global inheritance. Commands can use subcommands such as `/goal edit`; `/goal-settings` stays available for recovery.
- Configurable pause order: stop goal and turn together (the default), pause the goal first, or stop the turn first and wait for the user. Moving the pause key keeps Pi's interrupt available as a turn-only stop.

### Changed

- Controls keep the saved pause choice selected, show inheritance on narrow screens, and support paging through long lists. Questionnaire hints follow remapped keys while answer editing keeps Pi's text controls.
- CI uses three jobs for the same seven Pi versions, combines duplicate checks, runs isolated workflows concurrently, and skips runtime work for prose/assets-only changes.
- Develop and test against Pi 1.4.0. Use its native custom-turn prompt preparation while retaining the fallback for older hosts, honor startup cancellation, and run CLI checks against the repository's SDK.
- Accept `max` thinking for the completion auditor and blocker Oracle in settings and the selector.

### Fixed

- Skip audit-message settlement callbacks whose Pi context was invalidated by session replacement or reload, preserving replacement-session messages and scheduling intent (#90).
- Goal execution requests use the current Pi prompt and tool profile from their first request, including direct creation, draft confirmation, resume and reload. This fixes stale or missing prompt guidance on structured-transcript hosts without changing host internals.
- Restore immediate continuation by default. Enable **slow repeated idle replies (opt-in)** in `/goal-settings` → **Advanced execution** (`idleContinuationBackoff: true`) to slow repeated idle replies (#100). Delays persist and can be disabled live. Set a finite `maxAutonomousRuns` for a hard stop; pacing alone does not guarantee loop termination.
- Expose the project/global settings scope switch and keep delay timing and resume controls visible in the compact widget.

## [0.32.3] — 2026-10-02

### Fixed

- Generic `Provider finish_reason: error` failures are now classified as transient provider failures, so an active auto-continue goal recovers via the existing goal-level backoff ladder instead of being stranded. Quota and billing errors are still checked first and are never retried.

## [0.32.2] — 2026-10-02

### Fixed

- Dashboard keyboard navigation works again. The live widget component reference was never assigned, so the expanded-dashboard arrow keys and the compact Ctrl+Shift scroll chords did nothing, and a widget refresh after a state change was silently skipped. The reference is now passed to the widget factory at both registration sites and cleared when the widget is torn down.
- One physical key press acts once. With the Kitty keyboard protocol active, holding or releasing a Goal shortcut (dashboard toggle, auditor toggle, Escape while the dashboard is expanded, navigation keys) no longer toggles or scrolls repeatedly.
- A dashboard keybinding change made through the settings applies without restarting the session; the bindings are read when a key arrives.
- The expanded dashboard anchors its viewport before the first scroll, keeps compact scroll chords away from the hidden task list, and owns the plain arrow keys even when the task list fits.
- HTTP/2 `PROTOCOL_ERROR` provider failures are classified as transient, so an active goal run uses the existing network backoff instead of stopping on a stream error such as `stream error: stream ID 1; PROTOCOL_ERROR; received from peer`. Quota and billing errors are still checked first and are never retried.

## [0.32.1] — 2026-10-01

### Documentation

- Remove the pi compatibility line from the README. It restated the supported host range that the `peerDependencies` in `package.json` already declare, and commit 4c65316 had already removed it once. The widening to pi 1.0.0 in 0.32.0 is unaffected; the supported range lives in `package.json`.

## [0.32.0] — 2026-10-01

### Changed

- **pi 1.0.0 support.** The supported host range widens to `>=0.83.0 <2.0.0`, so pi 1.0.0 is supported alongside the 0.83-0.87 range that 0.31.7 added, rather than replacing it. Development and verification move to 1.0.0. No existing extension code needed changing: comparing the 0.84.1 and 1.0.0 type declarations across the three SDK packages, every declaration file that was removed is unused here, and `ExtensionAPI.on()` returning an unsubscribe function is not used, because every handler is registered once at activation.
- Stop reporting the autonomous-run allowance when there is none. The `Autonomous runs: used/limit` line is left out when `maxAutonomousRuns` is unlimited, because an unlimited allowance has no limit to report. A finite allowance is reported as before and can be hidden with the new `showAutonomousRuns` setting, which defaults to on. Enforcement is unchanged.
- Remove next actions. A ready disposition no longer carries a `nextAction`, the model declares `{ kind: "ready" }` without a `next_action` argument, and the `Next action:` line is gone from the dashboard, `/goal-status`, `get_goal`, and the agent prompt. `decision.purpose` is unchanged, so dispatch, repair, kickoff, and recovery behave as before. Goals saved before this change still load, with the field stripped during normalization. A repair or recovery dispatch no longer carries per-run text; a missing declaration still costs one repair and then pauses.
- Stop the drafting tool from inventing token budgets. A drafted goal carries no budget unless the user asked for one. Goals have always started budgetless, and the drafting tool had a schema description but no prompt guideline, so the model could set one that was never requested.

### Added

- Handle the `session_compact_failed` event, which is new in pi 1.0.0. `session_before_compact` already charges the goal and `session_compact` re-arms the compaction reminder, so a failed compaction passed without notice and left the goal uncompacted. The handler is registered through a local type alias because the event does not exist before 1.0.0; on hosts that never emit it, it is never called.
- `scripts/live-session-check.mjs` drives a pi `--mode rpc` session through draft, confirm, execute, audit, and archival. `createAgentSession` and `createExtensionRuntime` are stubbed or injected in every test, so the auditor's session construction was typechecked but never run.

## [0.31.9] — 2026-09-24

### Documentation

- Update the README Pi link to https://pi.dev.

## [0.31.8] — 2026-09-22

### Documentation

- Keep the README focused on the established overview through Settings; move detailed technical guidance into the packaged advanced-usage guide.
- Add repository instructions preventing unsolicited README expansion. No runtime behavior changes.

## [0.31.7] — 2026-09-22

### Fixed

- Keep deferred goal widgets independent of replaced host contexts (#78); support tested Pi 0.83–0.87 hosts (#77).
- Preserve advancing implicit-cache prefixes with bounded request-only tails and relocate explicit markers past effort-only messages (#71, #79). Distinguish cumulative spending from context occupancy (#76).
- Prefer rich questionnaires on capable RPC hosts while preserving primitive fallback and cancellation (#66).
- Allow independent unfocused prompt suppression (#72, #75) and opt-in shared goal storage via `goalsRoot` / `PI_GOAL_ROOT` (#73). No new commands or tools.
- Show effective token budgets on creation and support confirmed budget changes through the existing `/goal-tweak` flow (#59), preserving progress and consumed usage. Coalesce simultaneous budget threshold warnings.

## [0.31.6] — 2026-09-17

### Fixed

- Preserve prompt-cache prefixes across normal turns, checkpoints, and tool loops (#67): move live goal state out of the system/history prefix, keep bounded checkpoint markers in place, and place existing Anthropic/Bedrock cache breakpoints before transient state. Provider cache settings remain unchanged.


## [0.31.5] — 2026-09-16

### Changed

- Restore implicit continuation by default (#63), including reasoning-only executions and final-task wrap-up, with no tool/progress gate or cooldown. Execution contracts are now opt-in through `strictExecutionContract: true`; default mode accepts optional ready decisions but rejects new waits. Existing waits retain their bounds and repair behavior. Run/token limits and durable dispatch safeguards remain unchanged.

## [0.31.4] — 2026-09-14

### Changed

- **Explicit execution contract (#55)** — automatic continuation is on by default with no run-count limit, using saved ready/wait decisions. Optional `maxAutonomousRuns` caps runs; zero disables them, including when overriding a global allowance. `/goal-resume` renews consumption and works without a configured limit. Tool names no longer determine continuation.
- Outstanding wait deadlines apply to recovery and repair dispatches, including those delayed by host readiness.
- Added durable, bounded waits, `pi-goal:wake` signals, atomic generation-tagged dispatch claims, one-shot contract repair, and scheduling status. Existing goals remain readable; interrupted dispatches require explicit resume. Independently triggered host runs remain outside the extension's allowance.

## [0.31.3] — 2026-09-14

### Fixed

- **RPC task approval (#52)** — task proposals use native selection dialogs on RPC and non-terminal hosts. Cancelled or unavailable dialogs preserve existing tasks; the existing headless and explicit auto-confirm policies remain supported.

- **Empty-turn auto-continue loop** — `agent_end` clears the turn_end continuation timer, then `agent_settled` re-queued with `force: true` even when the run called no goal-work tools. A no-tool reply (for example "Paused. No action." after `/goal-resume`) therefore injected another checkpoint forever. Auto-continue now waits for meaningful work in that agent run. User resume, goal creation, and session kickoff still start the first continuation.

## [0.31.2] — 2026-09-08

### Changed

- Simplified the README and package description to explain goal creation, regular and Sisyphus goals, tasks, completion auditing, commands, and core settings.
- Update the Pi extension ranking before each release, including both badge themes and README accessibility text. Release retries reuse the recorded ranking; dry runs do not update it. No daily schedule is used.
- Include badge images in the npm package.

## [0.31.1] — 2026-09-08

### Fixed

- **Guided drafting on RPC and browser hosts (#45, #47, PR #46)** — native select/input dialogs retain question and proposal context, recommendations, custom answers, and auditor selection. Missing or incompatible terminal UI no longer crashes drafting or flashes a spurious web-host error. Cancelled, unavailable, and failed dialogs never confirm unseen proposals; errors preserve the draft and explain the next step.
- **Audit tool-result pairing (#48)** — audit transcript messages wait until the agent settles and never trigger a model turn. Display-only audit events are excluded from provider context, including events already stored in affected histories, preventing duplicate or unpaired tool results without editing session files. Live audit progress and ledger evidence remain available.
- **Forked subagent prompt collisions (#49)** — delegated children no longer initialize goal tools, state, accounting, or continuation loops. Fresh, forked, resumed, and nested children retain ordinary conversation while leaving parent goal ownership untouched.

## [0.31.0] — 2026-09-07

### Performance and token overhead since 0.30.5

- **38% smaller extension-added model context** across 14 active workflows: 145,134 → 89,993 serialized characters. This estimates input-token overhead; it is not a claim of 38% fewer total billed tokens.
- **6× faster expanded dashboard rendering** with 50 long tasks: 1.71 → 0.28 ms.
- **Over 99.9% less time to display recent activity** with 100,000 history events: 11.9 → 0.003 ms. This measures indexed warm reads, not initial history loading.
- Direct comparisons use identical fixtures and SDK 0.84.1. Raw measurements, limitations and reproduction are in `specs/2026-09-07-release-0-31-0/`.

### Changed

- Reduced model context through applicable tool profiles, shared guidance, bounded objective/task excerpts, and lossless `get_goal` detail pages. Existing tool names and single-task forms remain supported.
- Added ordered atomic `update_goal_task` batches, with full rollback on invalid transitions and individual ledger events.
- Indexed ledger activity, audit and Oracle state; reused task presentation across usage updates; removed full-history copies on append. Version 3 checkpoints rebuild older/corrupt derived data, retain Oracle results and use correct Unicode byte offsets.
- Buffered writes now reject competing revisions before overwriting state; completion audits require successful persistence. Isolated auditor/Oracle sessions release resources, and Oracle requests share the parent runtime and cancellation path.
- Corrected SDK context measurement and added isolated before/after runtime, allocation, context, provider-payload, and capped live evaluation evidence under `specs/2026-09-07-runtime-token-optimization/`.
- Added bounded caches for settings, task content, detail pages and text layout; streamlined task updates, storage reads, session diagnostics and auditor previews. Consolidated auditor instructions and bounded oversized post-compaction task context while retaining lossless retrieval.

### Verified

- 923 tests, TypeScript, lint, context and performance gates pass. SDK 0.83.0 and 0.84.1 each pass 888 serial compatibility tests and six provider-payload cross-checks.
- Regular/Sisyphus goals, drafting, tasks, verification, independent auditing, Oracle, budgets, controls, saved data and recovery remain supported.

## [0.30.5] — 2026-08-25

### Fixed

- **Provider-side aborts no longer pause goals mid-outage** — an assistant
  message with `stopReason:"aborted"` arriving without a user abort signal
  (transport-level termination during a provider outage) now routes into the
  bounded unbounded recovery instead of pausing the goal. All three lifecycle
  handlers (`message_end`, `turn_end`, `agent_end`) are signal-aware: only a
  genuine user Esc (`ctx.signal.aborted`) pauses.
- **429 rate limits are recoverable** — HTTP 429 payloads ("Provider returned
  error ... temporarily rate-limited upstream") were not classified as
  transient, so recovery never scheduled. Classification now covers `\b429\b`
  and rate-limit wording; quota/billing exhaustion (`insufficient_quota`,
  `out of budget`, usage-limit errors) remains fail-fast via a new exclusion
  list that wins over transient matches.

### Added

- Live-pi e2e scenario for sustained 429 outages and a full real event-ordering
  regression test (`message_end → turn_end → agent_end → agent_settled`)
  proving provider-side aborts engage recovery without pausing.

## [0.30.4] — 2026-08-25

### Added

- **Live-pi e2e regression guard for network-error recovery** —
  `tests/e2e/network-recovery-rpc.test.ts` drives a real pi subprocess
  against a mock provider returning the exact reported failure
  (`503 server_error: Upstream request failed: Endpoint is unavailable.`)
  and asserts the full unbounded backoff loop engages: escalating
  "(recovery N, unbounded)" notifications, checkpoint continuation
  delivery after settle. Skips automatically when the `pi` CLI is absent.

### Verified

- Field report of "unlimited retry not working" reproduced against real pi
  on this tree: classification, scheduling, escalation, and checkpoint
  delivery all work; the failing session predated 0.30.3 (extensions load
  once per session). Restarting sessions loads the fixed behavior. See
  `specs/2026-08-23-network-error-backoff/MILESTONES.md`.

## [0.30.3] — 2026-08-25

### Fixed

- **503 `server_error` outages now engage goal recovery** — regression fix:
  transient provider failures such as `Error: 503: {"type":"server_error",
  "message":"...Upstream request failed: Endpoint is unavailable."}` were not
  classified as network errors (the old matcher required the literal text
  "network error"), so the goal-level backoff never scheduled and active
  auto-continue goals stranded after Pi's built-in retries exhausted.
  Classification now covers HTTP 5xx-style outages (`server_error`,
  502/503/504/529, service unavailable, bad gateway, gateway timeout,
  upstream request failed, endpoint unavailable, overloaded); 4xx auth and
  malformed-request errors remain non-retryable.

### Changed

- **Unbounded-by-default recovery** — after Pi settles with a transient
  provider failure, an active auto-continue goal keeps retrying on the
  escalating backoff ladder (5–80s), plateauing at the maximum delay until
  the provider recovers, instead of giving up after five attempts. The cap
  and delays are configurable via layered settings:
  `networkRecovery.maxAttempts` (0/unset = unbounded) and
  `networkRecovery.maxDelayMs` (default 80000), or the
  `PI_GOAL_NETWORK_RECOVERY_MAX_ATTEMPTS` /
  `PI_GOAL_NETWORK_RECOVERY_MAX_DELAY_MS` environment overrides.
- Recovery notifications distinguish bounded progress (`recovery 2/5`) from
  unbounded (`recovery 2, unbounded`).

## [0.30.2] — 2026-08-24

### Added

- **pi.dev ranking badge** — README badge linking to `pi.dev/packages`,
  rendered as theme-aware SVG images (dark and light variants) so it displays
  correctly on GitHub in either color scheme. Meta text now reads
  "as of Aug 2026".

## [0.30.1] — 2026-08-24

### Added

- **Project logo** — added `pi-goal-x.png` as the README logo and as the
  package gallery image for `pi.dev/packages`.

## [0.30.0] — 2026-08-23

### Fixed

- **Network-error recovery for active goals (#36)** — after Pi exhausts its own
  provider retries with `network_error`, an active auto-continue goal now
  retries through a bounded 5/10/20/40/80-second backoff ladder. The fallback
  begins only after Pi settles, cancels cleanly on user interaction or goal
  lifecycle changes, and leaves the goal active with a clear warning after the
  capped recovery budget is exhausted.

## [0.29.0] — 2026-08-23

### Added

- **Complete model-context accounting (PR D)** — `npm run context:measure` /
  `context:gate`: composed-request measurement over 22 deterministic fixtures
  including active tool schemas; committed deterministic baseline.
- **Single-source active-goal prompt (PR E)** — current task rendered once,
  lifecycle rules stated once, concise `get_goal` default with optional
  verbose mode, `PI_GOAL_PROMPT_PROFILE=legacy-v1` emergency fallback.
  Composed requests reduced on every task fixture.
- **UI/model payload separation (PR F)** — audit events display-only;
  auditor progress derived from session events (progress tool removed);
  auditor prompt single-source; post-compaction delta.
- **Opt-in read-only blocker Oracle (PR G, #26)** — one stronger-model
  consultation per distinct blocker before blocking. Default off; explicit
  provider/model required; read-only session; follow-up gating; durable
  ledger events.

### Changed

- `update_goal({status:"blocked"})` now requires a `reason` describing the
  concrete blocker (feeds the blocker fingerprint and ledger record).
- Tool schemas grew by +136 bytes/request (`attempted_actions` parameter).

## [0.28.0] — 2026-08-23

### Added

- **Layered global settings (clean rewrite of #27)** — settings now resolve per
  leaf as `environment > project > global > defaults`. Global file:
  `~/.pi/agent/pi-goal-x-settings.json` (honors `PI_CODING_AGENT_DIR` and
  `PI_GOAL_GLOBAL_SETTINGS_FILE`); project file unchanged. Explicit `false`/`0`
  in a lower layer override inherited values; nested keybindings inherit per
  key; unknown keys are reported as diagnostics without erasing valid keys;
  writes are atomic and lock-protected against concurrent processes.
- **Scope-aware settings UI** — `/goal-settings` shows each row's effective
  value and source, can edit the project or global layer, and can remove an
  override to return to inheritance. Headless mode reports both paths.
- **`hideUnfocusedBanner` setting (clean rewrite of #29)** — optionally
  suppress the unfocused above-editor widget and status hint. Layered, with
  live hide/restore on toggle. Focused dashboards, audit UI, and the
  model-facing `[PI GOAL UNFOCUSED]` safety guidance are unchanged.
- **`npm run test:settings-race`** — two-writer concurrency coverage for the
  locked settings mutation path.

## [0.27.5] — 2026-08-23

### Fixed

- **Issue #30 — continuation checkpoints no longer persist the full goal prompt**
  Every auto-continue turn persisted a full continuation prompt (~6.4K chars:
  objective, task list, verification contract, lifecycle policy) as a custom
  session message; one reported session accumulated 851 byte-identical copies
  (~5.4 MB). Checkpoints are now bounded v2 trigger markers (≤160 chars) with
  structured metadata; the complete goal state is injected exactly once per
  turn via the system prompt, so nothing about model-facing behavior changes.
  Provider context retains at most one historical checkpoint marker; older
  markers are filtered out and legacy full checkpoints remain parseable.

### Added

- **Checkpoint health report** — `/goal-recovery` and `/goal-status health`
  now report persisted checkpoint counts, legacy/v2 classification, bytes
  spent on checkpoint content, and projected post-recovery size (read-only).
- **Offline session recovery CLI** — `pi-goal-x-recover` repairs existing
  oversized session files: dry-run default, `--apply` gated behind
  `--confirm-pi-closed`, timestamped backup, atomic rename, unchanged entry
  ids/parent links/line count/header, non-goal and malformed lines preserved
  byte-identically, idempotent. See README "Session checkpoint recovery".
- **B10 checkpoint-growth benchmark** gating persisted growth, provider-visible
  checkpoint count, recovery reduction, and composed-request duplication in
  `bench:gate:naf`.

## [0.27.4] — 2026-08-11

### Fixed

- **Agent writes no longer wipe the terminal scrollback when the widget +
  chrome overflow the terminal** — with the expanded widget plus the dock
  chrome (pending "Working…" line, status, editor, footer) taller than the
  terminal, pi's renderer treated every chat append and status/spinner tick
  as a change above its viewport top and full-rendered (`\x1b[2J\x1b[H\x1b[3J`),
  clearing the scrollback and forcing the viewport to the bottom every time
  the agent wrote. The widget now **sizes itself against the measured dock
  chrome**: it renders the sibling dock containers (pending + status + editor
  + footer) at the current width and caps itself at
  `terminalRows − (measuredChrome + 1)`, so the widget's block plus the
  chrome never exceeds the terminal — chat appends and status/spinner ticks
  become in-place diffs, never wipes, and scrolling up to read the chat
  holds while the agent works. The latch re-evaluates when the measured
  chrome changes (e.g. typing in the editor, the "Working…" status
  appearing); mock TUIs keep the static 6-row fallback.

Spec: specs/2026-08-11-stable-widget-height/

## [0.27.3] — 2026-08-11

### Fixed

- **Terminal stays scrollable while the expanded goal widget overflows it —
  no more jump-to-bottom on goal updates** — once the expanded widget was
  taller than the terminal, every goal-state change (usage tick, task
  completion, activity-feed growth, status change) altered the widget's
  rendered line count, which changed the buffer's line count, which made the
  terminal re-pin to the bottom — so scrolling up to read the agent's chat
  never held while the widget was active. The widget now keeps a **sticky
  cap**: the first render where its natural height reaches the terminal
  bound (`terminalRows − 6`) latches that exact height for the rest of the
  mode, rendering a deterministic head slice when content grows and blank
  rows when it shrinks, so the buffer line count never changes from
  goal-state updates. The cap adapts to the terminal (growing the window
  reveals more of the widget; when the widget fits, everything renders and
  terminal scrolling works), resets per mode (compact, expanded, audit,
  result card, debug, unfocused), stays optional for non-TUI callers
  (`/goal-status`), and emits no clear/scrollback-wipe sequences
  (`\x1b[2J`/`\x1b[3J`/1049).

Spec: specs/2026-08-11-stable-widget-height/

## [0.27.2] — 2026-08-10

### Fixed

- **Goal widget never fills the terminal — scroll-up works when the terminal
  is exactly the goal UI's height** — when the terminal window was just (or
  less than) the height of the goal UI, the widget rendered its full
  unbounded height: the goal UI consumed every row, the editor/chat fell out
  of the viewport, and every widget update triggered pi-tui's shrink
  full-render (`\x1b[2J\x1b[H\x1b[3J`), erasing terminal scrollback — so
  scrolling up had nothing to show. The widget now reads the terminal height
  at render time (`tui.terminal.rows`) and bounds its rendered lines to
  `terminalRows − 6` (reserving the status line, editor, footer, and a chat
  row) across every state (compact, expanded, audit, debug, result card,
  unfocused). The bound is a deterministic head slice: content that fits
  renders exactly as before, the widget never oscillates, and non-TUI
  callers (`/goal-status`) stay unbounded.

Spec: specs/2026-08-10-widget-height-bound-scrollback-fix/

## [0.27.1] — 2026-08-10

### Fixed

- **Questionnaire custom answers now accept typed input** — the shared
  questionnaire dialog (used by `goal_question`, `goal_questionnaire`, and
  the draft-confirm prompt) never anchored a text cursor: the dialog
  container was not `Focusable`, so the embedded editor emitted no
  `CURSOR_MARKER` and the hardware cursor stayed hidden for the whole dialog.
  Per pi's TUI contract this breaks IME/composed input (e.g. CJK candidate
  windows have no anchor) — reported as "the agent is not accepting my text
  input". The container now implements `Focusable` and propagates focus to
  the editor while typing; the hardware cursor is on during input mode and
  released on exit.
- **Every questionnaire option is immediately viewable** — the options list
  is no longer an internal scrollport that clips options behind
  arrow-key/Page scrolling at bounded terminal heights. All options (plus
  the "Write your own answer..." row) render in the initial frame; on
  overflow the question/context section yields first (it stays in the agent
  transcript). The scroll viewport remains only as a last resort when an
  option list alone exceeds the terminal height. The dialog never exceeds
  the terminal-height bound (churn guard preserved).

## [0.27.0] — 2026-08-09

### Added

- **`/goal-refresh`** — re-reads the pool, ledger (incl. checkpoint), and
  settings caches from disk and reports what changed; the explicit user-owned
  path for picking up external edits to `.pi` files (no watchers, no per-turn
  polling).
- **`/goal-recovery`** — read-only storage/recovery report: malformed goal
  files, malformed ledger lines, stale locks, and orphaned pool-snapshot
  entries. `/goal-recovery repair` removes stale locks and refreshes the pool
  snapshot after confirmation, with every touched file backed up to
  `.pi/goals/.recovery-backup/` first (malformed files/lines are reported
  only — never rewritten).
- **Versioned atomic ledger checkpoint** (`.pi/goals/.goal-ledger-
  checkpoint.json`) — startup loads the reconstructed state and replays only
  the ledger tail instead of parsing the whole JSONL; written atomically on
  the mutation path (throttled to hold the append headroom), with automatic
  full-parse fallback for missing/corrupt/version-mismatched checkpoints.
- **GitHub Actions CI** — Node 22 + 24 matrix runs `npm ci` → check → lint →
  test:all → selfcheck → pack dry-run → audit → NAF benchmark gate on every
  push and PR.
- **Engineering contract** — `package.json` declares Node `>=22.15.0` and pi
  SDK peer ranges `>=0.83.0 <0.85.0` (compat-tested on 0.83.0 and 0.84.1);
  Dependabot (weekly); a small ESLint gate; `noUncheckedIndexedAccess`
  enabled; superseded `docs/goal-ts-refactor-test-strategy.md` no longer
  shipped in the tarball.
- New benchmark rows for the checkpoint path and the pool-snapshot fast path
  (see BENCH-AFTER.md).

### Fixed

- **Pool-snapshot cold-start fast path** — the snapshot lived inside the
  goals directory whose mtime it uses as its freshness key, so its own write
  invalidated the key and every cold read paid an extra readdir fallback
  (3 ops instead of the claimed 2). Moved to `.pi/.goals-pool-snapshot.json`;
  `B1.pool.cold` is back to 2 ops; legacy in-dir snapshots are still read as
  a one-time fallback.
- **Test runner on Node 22** — `--test-isolation=none` (Node ≥ 23.4 only) is
  now probed and omitted on older releases, so the suite runs on the
  declared Node 22.15+ floor (verified 785/785 on Node 22.23).

## [0.26.3] — 2026-08-09

### Added

- `/goal-status health` provides a concise, read-only check of goal focus,
  lifecycle, active-file presence, malformed ledger entries, task progress,
  and token-budget pressure.

### Fixed

- Turn-buffered mutations now remain retryable when a per-goal lock is
  temporarily contended instead of being silently discarded.
- GoalService mutation paths share one batched ledger append and diagnostic
  implementation, reducing duplicated persistence logic and improving
  multi-event write performance.

## [0.26.2] — 2026-08-09

### Fixed

- **Goal questionnaire never hides options when height-bounded**: the
  terminal-height churn guard sliced options out of the `goal_questionnaire`
  dialog — the select-mode fit kept only the TOP options (option 2+ dropped
  entirely, e.g. a long question + 2 options at a 9-line bound), the
  context-heavy path could drop the first/recommended option, and there is no
  scrollback fallback (the tool-call line shows only the tool name), so a
  hidden option was a blind option. The dialog is now a `less`-style viewport
  over the full content: nothing is truncated, every option stays reachable
  via in-dialog scrolling (PageUp/PageDown page, Ctrl+↑/↓ line-scroll, ↑/↓
  selection auto-follows into view), a themed `▲ N more` /
  `… +N more · PgUp/PgDn scroll` edge indicator advertises clipped content
  (dashboard convention), the question and context are never ellipsized, and
  the churn-guard bound is preserved (the frame never exceeds the terminal
  height). Input mode keeps the editor prioritized; proposal confirmations
  keep their task + auditor segment protection unchanged.

## [0.26.1] — 2026-08-08

### Fixed

- **Proposal confirmation dialog restores the auditor toggle on bounded
  terminals**: the terminal-height churn guard sliced the interactive auditor
  status line ("●/○ Auditor enabled/disabled (press 'a' to toggle)") out of
  the confirmation frame, so the auditor on/off state could no longer be seen
  or changed at goal-propose time. `findProposalPresentationSegments` is now
  ANSI-aware (the plain-text task scan broke on styled lines and collapsed the
  tasks section to its header — rendering an empty `┌─ TASKS ─┐` box), keeps
  box-drawn task sections complete, and pulls the protected tail back to the
  auditor line so the toggle stays in frame within the height bound.
- **One task set per proposal**: the `propose_goal_draft` scrollback
  presentation now shows exactly the task set that will be persisted — a tweak
  without an explicit list shows the retained current list (previously a
  derived-from-objective phantom that was never applied), and the derived
  fallback for new drafts derives from the same objective text the apply path
  persists (Verification contract line stripped), so shown == persisted.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html)
with the `0.x` prefix indicating pre-1.0 development.

---

## [0.26.0] — 2026-08-07

### Fixed

- The goal-draft confirmation dialog no longer silently drops the
  "Tasks proposed for confirmation" section (or other contract sections)
  when the terminal is short. The bounded frame now keeps the dialog head,
  the tasks section, and the Confirm/Continue/Cancel options with footer
  within the height limit, sacrificing only the objective-box middle
  in-frame; the complete goal — every objective-contract section and every
  task line — is rendered into the scrollable terminal buffer the moment a
  proposal is made, so nothing is omitted and the user can scroll to re-read
  the full draft while deciding. The churn-guard invariant is preserved (the
  opened frame never exceeds the screen, so scrollback is never wiped),
  content that fits renders byte-identically, and no paging or new dialog
  chrome was added.
- Agent question dialogs no longer render unbounded on short terminals: the
  dialog height limit now falls back to reserving four rows for host chrome
  when the previous-frame height is unavailable (pi 0.84 fullscreen
  renderer), keeping questions readable.

### Changed

- Bumped `@earendil-works/pi-ai`, `@earendil-works/pi-coding-agent`, and
  `@earendil-works/pi-tui` to 0.84.1.
- Goal auto-continuation now starts only after the agent fully settles
  (`agent_settled`) instead of at `agent_end`, avoiding polling a stale busy
  context for minutes on pi 0.84 while retries, compaction, and queued
  messages drain.

### Documentation

- Added spec docs for the question-readability fix and the goal-draft
  tasks-visibility fix (PRODUCT/TECH/MILESTONES under `specs/`).

---

### Changed

- The compact dashboard footer right-aligns a `Ctrl+Shift+A: toggle auditor`
  note beside the auditor dot (wide/medium layouts only) instead of
  appending the chord to the left hint — making explicit that the shortcut
  turns the focused goal's independent auditor on and off. Narrow/minimal
  layouts keep just the dot. Toggle behavior, keybinding, `auditor_toggled`
  ledger event, and inert guards are unchanged; the expanded dashboard
  stays byte-identical.

---

## [0.25.3] — 2026-08-07

### Changed

- Goal tweaks now auto-resume a stalled goal: confirming `/goal-tweak` on a
  paused or blocked goal transitions it to `active` (pause metadata cleared,
  `goal_resumed` ledger event with reason `tweak`, accounting and
  auto-continuation restarted). `budget_limited` remains a hard resource
  gate; an already-active goal is unchanged.
- Tweak drafting defaults the auditor toggle to the goal's persisted per-goal
  setting (`skipAuditor`) instead of the global `auditor disabled` setting,
  so the auditor on/off status survives a `/goal-tweak` unchanged (global
  settings remain the fallback when the goal has no per-goal value).
- The hard 4000-character objective limit is removed. Goal objective length
  is now governed by a new `objectiveMaxChars` setting (`0`/unset = no
  limit, the default), configurable via the settings menu or
  `PI_GOAL_OBJECTIVE_MAX_CHARS`, and enforced consistently across
  `create_goal`, `propose_goal_draft`, and `/goal-tweak`.

### Added

- The compact goal dashboard shows the focused goal's independent-auditor
  status as a minimal dot integrated into the bottom-right of the box
  border: green (`●`) when the auditor is on, gray when off. `Ctrl+Shift+A`
  toggles it per-goal from the UI — persisted to the goal file
  (revision-safe), with an `auditor_toggled` ledger event, a dashboard
  refresh, and a notification; wide/medium footers advertise the chord, and
  the toggle is inert when no goal is focused, a goal modal is open, or the
  goal is complete.

## [0.25.2] — 2026-08-07

### Changed

- Goal widget: the compact and expanded dashboard status lines now show
  `goal: <status> [<elapsed> <tokens>] (+N open)` (footer-status formatting:
  `running`, `paused (agent)`, `blocked`, … plus usage) instead of
  `Focused: yes / Other goals: N`; the usage moved from the header into the
  status line. The focused-goal footer line at the bottom of the pi screen is
  removed — the widget is the single home for goal status (the unfocused
  `goal: unfocused [N open]` hint is kept).
- Goal widget (compact dashboard): the `Tasks` section header now carries
  the top-level counts (`Tasks · ✓N done · M open`, skipped counted as
  done) plus a compact progress bar at the end of the row; the standalone
  `Tasks  [bar] X/Y · %` progress line is removed from the compact view
  (the expanded dashboard keeps its Progress section). Task rows with
  direct subtasks show a muted `▸ done/total` marker.
- Goal widget (compact dashboard): the current task's subtask progress bar
  moved **beside** the task progress bar in the `Tasks` header row
  (`· Sub done/total` + bar, shown only when the current task has
  subtasks; narrow mode drops the `Sub` word so the full counts fit at 50
  columns, minimal mode omits the segment) and the standalone compact
  `Subtasks  [bar] 2/3 · 67%` line was removed — the expanded dashboard's
  Current-task block keeps its subtask line.

## [0.25.1] — 2026-08-06

### Fixed

- Settings menu: positive-integer rows validate against a row-specific lower
  bound, so `stall timeout (minutes)` (default `0` = no stall timeout) can be
  set to `0` instead of being forced to min `1` like `subtaskDepth` (#19).
- Completion audit: the verdict marker (`<approved/>` / `<disapproved/>`) is
  accepted only as the final non-empty line of the auditor report; a prose
  mention of the marker elsewhere no longer counts as a verdict (#20).
- Completion audit: the objective, executor claim, goal details, verification
  contract, warm context, and task titles are escaped before interpolation, so
  payload text can no longer close a `<...>` section early and read as
  instructions (#21).
- `update_goal({status: "blocked"})` and `update_goal({status: "paused"})`
  now surface the mutation failure (e.g. revision conflict, goal modified by
  another process) instead of reporting success, and keep the turn alive so
  the agent can retry (#22).
- Escape on a live goal pauses it AND passes the key back to pi so the
  running tool execution / current turn is aborted — Escape stops the
  "working", it doesn't just flip the state. Escape while the goal is already
  paused passes through to pi to stop the current turn without any goal
  state change (restores the pre-runtime-overhaul behavior).

## [0.25.0] — 2026-08-06

### Changed (performance — non-agent flows ≥10x on most hot paths)

- Zero-op write-through session caches for settings, the goal pool, and the
  ledger: steady-state per-turn reads no longer touch disk at all (previously
  stat+read per call). Caches are invalidated by every extension write and
  reset at the session boundary, so all extension-mediated changes are always
  observed; the lock + revision check still guards cross-process writes.
- Ledger appends are direct O_APPEND writes with a per-directory mkdir memo
  (was temp-write→read→append→unlink per event; batched appends are one
  write). `appendGoalEvents` keeps the in-memory ledger cache current.
- Lock acquisition default window shrinks to ~10ms (was ~200ms): contended
  writes fail fast and the caller defers via the turn buffer instead of
  freezing the TUI.
- Ledger reconstruction uses generation-based focus tracking (O(1) per focus
  event instead of clearing every goal's flag — quadratic on focus-dense
  ledgers).
- Prompt task-list block compaction (formatting-only; pending task + contract
  on one line).
- Cold session start: the parsed active pool is persisted to
  `.pi/goals/.goals-pool-snapshot.json` and kept current by every extension
  write, so a fresh process loads the pool in ~3 fs ops instead of 2 per goal
  file (pool scan 102→3 ops, session startup 105→4 ops on this machine; the
  goals-dir mtime + filename-set check still forces a rescan on external
  add/remove). Settings cold load dropped its redundant stat (2→1 op).
- Bench harness: cold-start rows via fresh child processes
  (`b5b-cold-start.mjs`), before/after now 95 rows; four goal dialogs and
  tool-call headings remain byte-identical.

### Benchmarks

- Agent-free harness extended to the 0.24.0 unified-dashboard surface
  (15 new rows) and campaign-isolated before/after baselines
  (`experiments/bench/campaigns.mjs`; `npm run bench:naf`, `bench:gate:naf`,
  `classify.mjs`, `diff-bench.mjs`). Headline after numbers on this machine:
  pool scan @25ms/op 1.6s→0, settings load 33→0ms, per-turn reads 13→0 fs
  ops, startup 104→0 fs ops, lock contention 245→~17ms, ledger
  reconstruction 6.4→0.6ms @10k events, 4-event ledger append 20→1 fs op.

## [0.24.0] — 2026-08-06

### Added

- **Scrollable, latest-completion-anchored task list**: the task list in the
  dashboard is a window over the plan-ordered list that defaults to showing
  the most recently completed tasks (`completedAt` anchor) instead of the
  earliest ones, with `↑ N more` / `… +N more` indicator rows. The expanded
  dashboard is modal and scrolls with `↑/↓`, `PgUp/PgDn`, and `Home/End`;
  the compact widget never touches the editor's arrows and scrolls with the
  free `Ctrl+Shift+↑/↓` chords (consumed only when the list overflows, with a
  `Ctrl+Shift+↑↓: scroll` footer hint). A new completion re-anchors the
  window. `/goal-status` renders the same anchored window as a static
  snapshot; the window and indicators stay width-safe at 40–140 columns.
- **Unified goal dashboard** (see `docs/unified-dashboard.md`): one dashboard
  component in compact (above-editor) and expanded modes, driven by a shared
  pure presentation model (`extensions/widgets/goal-dashboard-model.ts`) used
  by the widget, `/goal-status`, and the completion flow.
- **Expanded dashboard**: the full task tree (✓ complete, ▸ current,
  ~ skipped, · pending), current-task block with verification contract and
  evidence, goal-level verification, and a recent-activity feed derived from
  the durable ledger. `Ctrl+Shift+T` toggles compact/expanded; `Esc`
  collapses.
- **Merged task overlay**: the separate task-list overlay registration is
  removed; its behavior moved into the dashboard's expanded mode.
- **Persisted current-task state**: optional `currentTaskId` on goal records
  (execution focus, distinct from completion status), `task_started` ledger
  event, `update_goal_task(status="start")`, normalization that accepts only
  existing pending tasks, and focus preservation/clearing on task-list
  restructuring. Legacy goal files load without the field and are never
  rewritten.
- **Improved `/goal-status`**: standard mode renders the same dashboard model
  (compact dashboard + current-task details + recent activity + last audit
  result, no settings noise); `/goal-status verbose` adds full diagnostic
  detail (id, revision, objective, tree with evidence and contracts, ledger
  history, budget, pause/blocker, paths, audit report, settings provenance).
- **Structured audit progress**: the audit widget shows five check stages
  (objective, verification, tasks, workspace, decision) with a progress bar
  and auditor identity; raw tools/output appear only in expanded/debug mode
  or on failure. Approval and changes-required result cards follow the audit.
- **Archive-result improvements**: successful archival emits `goal_archived`
  and reports the real archive path; failure never claims success, keeps the
  complete record recoverable, reports the remaining path, and writes a
  `goal_archive_failed` diagnostic ledger event.
- **Drafting polish**: durable proposal summary (objective, plan,
  verification, continuation, auditor state) in the transcript for every
  proposal outcome; richer confirmation output (goal id, file, task count,
  verification, auditor, budget); questionnaire answers are captured before
  draft state is cleared and appear in the created-goal report.
- **Width safety**: compact and expanded layouts adapt to wide/medium/narrow/
  very-narrow terminals; no rendered line ever exceeds the terminal width
  (asserted by golden tests at 40/50/60/80/100/140 columns).
- **End-to-end lifecycle test** (`tests/e2e/goal-lifecycle-dashboard.test.ts`)
  covering guided creation through archival (plan §19.9).
- **Compact tracker polish**: the compact dashboard now shows the top-level
  task list by default (colored markers, aligned id column, truncated titles,
  `… +N more` overflow), rounded box corners, `·`-separated status bits, and
  marker colors via the theme abstraction with a monochrome fallback —
  consistent across the widget, the expanded dashboard, and `/goal-status`.
- **Goal-draft proposals always show the task list exactly once**: the F2
  derived-task preview now derives from the raw objective (boxed confirmation
  text prefixed every line with `│`, hiding checklist/ordered markers); a
  `/goal-tweak` confirmation renders explicit tasks once inside its box and
  previews the retained current list when no tasks are proposed.
- **Goal-tweak status preservation**: a `/goal-tweak` that proposes a task
  list merges it into the existing tree by id (§7.5) — steps that persist
  keep their status, evidence, and timestamps; new steps start pending;
  removed steps drop; `currentTaskId` clears when its task is no longer
  pending. A tweak without a task list retains the current list unchanged.
- **Goal-settings menu fixes**: the settings menu renders its nine rows
  correctly (the `stall timeout (minutes)` row edits its own key, invalid
  `thinking_level` picks warn instead of failing silently).

### Changed

- **Dashboard palette (pastel)**: the outer box frame is drawn in the theme's
  light steel gray-blue (`mdLink`) — clearly lighter than the old dark
  `borderMuted` and in the same hue family as pi's own borders — while the
  interior rules stay in the theme's gray (`muted`) for hierarchy. Task rows
  are pastel amber (`mdHeading`) with colour-coded markers *and ids* (✓
  complete muted green, ▸ current teal, ~ skipped gray, · pending amber),
  and the current task is fully accent (marker, id, title). The header brand,
  progress fractions, and budget gauge are tinted; blocked/budget states use
  soft red/amber instead of neon yellow, and the header meta and footer
  hints are muted. Everything still follows the theme with a monochrome
  fallback.
- The task-overlay shortcut (`Ctrl+Shift+T`) now toggles the unified
  dashboard instead of opening a separate overlay.
- Prompt task blocks surface the persisted current task with its contract.
- The test runner discovers `tests/e2e/*.test.ts` (`npm run test:e2e`).

---

## [0.23.0] — 2026-08-05

### Added

- **Benchmark harness (PLAN.md Part 4, B1–B9)**: `experiments/bench/` —
  agent-free (B8: pi packages stubbed, `createAgentSession` throws,
  `node:fs` counted/latency-injected, net/http/https/child_process
  forbidden), with a before/after baseline table + per-feature budgets
  (`npm run bench -- before|after`, `npm run bench:gate`).
- **Feature-enhancement set (E1–E7)**: goal history (last audit + recent
  events) in `get_goal`/`/goal-status`; effective-settings provenance
  report and env-override read-only rows in `/goal-settings`;
  `auditorProjectResources` opt-in setting (off by default) so auditor
  sessions can load project skills/extensions; budget progress line in the
  goal widget + remaining-vs-overshoot in the budget-limited steering;
  questionnaire Q&A echo in the created-goal report; sisyphus "At step N of
  M" in `get_goal`; expandable pause/block reason detail in tool results
  (collapsed headings byte-identical).
- **Feature set (F1–F6)**: task detail block in the goal-running widget
  (counts, next pending with contracts, recent completion evidence) with a
  `get_goal` mirror; objective→task bootstrap at creation (confirmation
  dialog + `set_goal_tasks` guidance); interactive task toggling in the
  Ctrl+Shift+T overlay (Enter, same gates as `update_goal_task`, evidence
  dialog for contracted tasks); sisyphus Step N/M badge + current-step
  highlight in the widget; stall detector (`stallTimeoutMinutes` setting,
  `[GOAL STALLED]` steering note, widget badge); token-budget threshold
  alerts at 50/75/90% (`goal_budget_warning` ledger events + notifications).

### Changed

- **Optimisations (P1-1–P1-13)**: cache-first read layer (settings, goal
  files, pool listing — mtime/size keyed), incremental ledger tail (O(1)
  per-turn reads, torn-line safe), one-transaction-per-turn mutation buffer
  (one lock + one write + one ledger batch at turn end, flushed before audit
  dispatch/pause/focus-change/reload), trimmed task-list prompt block
  (pending-first, completed/skipped collapsed to counts; 2154→387 est tokens
  on a 50-task tree) with prompt fragment memoization, strictly bounded goal
  lock (~200ms fail-fast instead of ~2.8s frozen), warm-start auditor (ledger
  tail seeded into the audit prompt), parallel async session startup (~100x
  on slow storage at 50 goals), batched ledger appends, microtask-coalesced
  widget renders, single shared task-count walker, deduplicated dialog
  scaffold + contract/render helpers, goal-state widget glue extracted to
  `widgets/goal-widget.ts`, debug-only surface gated behind `PI_GOAL_DEBUG`.
- **New ledger event types**: `goal_budget_warning`, `goal_stalled`.
- **New settings**: `auditorProjectResources`, `stallTimeoutMinutes`.

### Fixed

- **Prompt-cache namespace race (P1-4).** `goalPrompt` and
  `continuationPrompt` share one memoization cache; before this fix the cache
  key did not distinguish the builder, so a continuation prompt cached via
  `queueContinuation`'s 0ms timer could be served back as the active goal
  prompt on the next turn (a `[GOAL CHECKPOINT]` frame where a
  `[PI GOAL ACTIVE]` frame belonged). The key is now namespaced per builder,
  with a regression test covering both call orders.
- `loadGoalSettings` silently dropped the new `auditorProjectResources` and
  `stallTimeoutMinutes` fields from its returned object — now carried
  through (E3's setting was previously inert).

---

## [0.22.0] — 2026-08-04

Single consolidated release on the simplification branch: the codex-inspired
interface, the hardening pass, the goal-runtime follow-up, the post-review
hardening round (provider-error continuation guard, modal Escape isolation,
additive usage merge, `/goal-settings` redesign), and the dialog/scrollback
stability fixes (bounded questionnaire render, spinner suppression) with their
committed before/after harness all ship together as the one version after the
0.21 baseline.

### Reverted

- **Goal dialogs and tool-call headings restored to the pre-regression
  surface (commit `383ae52`).** The previous unreleased round (alternate-screen
  dialogs, full wrapped headings, bounded bottom overlay panels) is fully
  reverted: `propose_goal_draft` / goal questionnaire opens inline in the main
  TUI buffer via plain `ctx.ui.custom` (chat history visible above, terminal
  scrollback fully usable — no DECSET 1049 alternate screen, no `\x1b[2J`
  clears); the task-list confirmation and audit escape dialogs return to their
  centered 70% overlays; `update_goal` headings render the status word only,
  and `set_goal_tasks` truncates the change summary to 80 columns again.
  Terminal scrollback is enabled in full: dialog content stays in the main
  buffer and is readable by scrolling up, and opening/navigating/closing cause
  no viewport churn for content that fits on screen. (A pre-existing pi-tui
  shrink path could clear the scrollback when closing a dialog taller than
  the terminal — now eliminated by the churn guard below; the fits-on-screen
  surface is unchanged.)

### Added

- **Codex-inspired five-tool model surface:** `create_goal` (objective
  1–4000 chars, mode, optional `token_budget`), `get_goal` (stable snapshot,
  no nudge map), and `update_goal` — terminal outcomes `complete` (audited
  from actual evidence; optional `completion_summary` is an untrusted
  claim), `blocked` (set only after the same blocker recurs on three
  consecutive goal turns), and `paused` (immediate agent pause with required
  `reason` and optional `suggested_action`) — plus the two consolidated task
  tools `set_goal_tasks` (flat parent-linked task-tree definition with
  confirmation) and `update_goal_task` (per-task
  `complete`/`skipped`/`pending` status updates without stopping the turn).
- **Token-budget support:** optional `token_budget` on creation; when
  accounted usage reaches the budget the goal transitions to a distinct
  `budget_limited` status exactly once, emits a `goal_budget_limited` ledger
  event, and injects one-time wrap-up steering (summarize, do not start new
  work, do not claim completion).
- **Curated fourteen-command palette:** `/goal` and `/sisyphus` start
  guided drafting (bare `/goal` is never status); `/goal-direct` and
  `/sisyphus-direct` bypass it; `/goal-list`, `/goal-focus`, `/goal-unfocus`,
  `/goal-settings`, `/goal-tweak`, `/goal-clear`, `/goal-pause`,
  `/goal-resume`, plus `/goal-status` (read-only focused-goal summary) and
  `/goal-cancel` (discard the in-progress draft as a durable no-op).
- **Guided drafting runtime, restored as a first-class workflow.** Drafting
  runs in a transient, user-invoked profile with `goal_question`,
  `goal_questionnaire`, and `propose_goal_draft` (Confirm / Continue /
  Cancel with per-draft auditor selection); confirmation atomically creates
  the objective, verification contract, and task tree, then restores the
  execution profile. Drafts persist in branch-local `pi-goal-draft` session
  entries (survive compaction and tree navigation) with Resume/Replace/Cancel
  protection; Sisyphus proposals require ordered-step structure;
  contracts-disabled settings keep contract lines as plain prose.
- **GoalService/runtime/accounting extraction:** `goal.ts` is a thin
  installer; state lives in a shared `GoalCore` (goal-state.ts) with
  tools/commands/events/widget/format split into dedicated modules.
- **Cross-process mutation serialization:** goals carry a persisted
  monotonic `revision` (legacy records normalize to zero); `GoalService`
  acquires a per-goal filesystem lock, re-reads the authoritative file under
  it, and returns typed conflicts to stale writers instead of overwriting
  blindly. `update_goal_task` retries once only when the same task and
  status/structure remain unchanged; `set_goal_tasks` surfaces the typed
  conflict.
- **Enforced, portable experiment harness:** `SUPPORTED_CASES.json`
  membership is required before a run directory is created (raw dirs need
  `--allow-unsupported`); the provider smoke uses the selected model and
  validates HTTP status and JSON shape with capped response text; the outer
  timeout discovers `timeout`, `gtimeout`, then a bundled Node watchdog;
  shell tests with stubbed curl/pi cover resolution, payload, missing
  configuration, and timeout selection; an observations index marks old runs
  as historical evidence. Experiment cases B1–B2 and C1–C26 are migrated to
  the current interface with mechanical rubrics.
- **Test runner self-check:** `npm run test:selfcheck` asserts the
  discovered test entries match the pinned manifest.

### Changed

- **Settings menu is fully operable.** Every persisted field is selectable
  and editable through `/goal-settings` (`disableTasks`, `disableContracts`,
  `autoSelectSingleGoal`, `disabled`, `provider`, `model`, `thinkingLevel`,
  `subtaskDepth`); `subtaskDepth` validates the full input string (whole
  positive safe integers only) and repeated task toggles in one menu session
  reinstall the correct fixed three/five profile every time.
- **`/goal-clear` asks for confirmation.** Cancelling changes no file,
  focus entry, ledger entry, or runtime state (byte-for-byte no-op); headless
  runs return guidance without mutation. The focus is re-validated after the
  dialog so a stale confirmation never archives the wrong goal.
- **Task-list confirmation uses neutral labels.** The dialog offers Confirm
  task list / Keep current tasks and returns only a task decision — no
  goal-creation wording, questionnaire state, or auditor toggle.
- **Completion commits are failure-checked.** `commitGoalCompletion` returns
  a discriminated result and inspects `GoalService.apply`; a failed state
  mutation never renders a success report, a `goal_completed` event, or a
  focus clear, and deferred-archive failures surface as observable warnings.
- **Audit aborts produce one canonical outcome.** Escape during an audit
  records transient state only; the eventual user choice writes exactly one
  ledger event — `audit_skipped(user_aborted)` for complete-without-audit,
  nothing for continue-working — and continue-working leaves the goal active.
- **`/goal-tweak` is a guided, user-confirmed refinement** through
  GoalService (preserves usage/tasks/mode/budget, reactivates
  `budget_limited` goals), validated against the focused goal's revision and
  staying user-started — there is no steady-state `propose_goal_tweak`.
- **Capability parity without tool sprawl.** The agent can pause with a
  reason and optional suggested action; abandonment stays user-owned via
  `/goal-clear`; objective changes stay user-started via `/goal-tweak`;
  `completion_summary` is passed to the auditor as an untrusted claim —
  never evidence, never an approval bypass.
- **Bounded five-tool steering prompts** (10k fragment cap, objective
  escaping, three-turn blocker policy).
- **Pi SDK family upgraded to 0.83** (`pi-ai`, `pi-coding-agent`, `pi-tui`
  together; no forced audit-fix split). Both the full development graph and
  the published/runtime graph audit clean (transitive advisories fixed with
  same-major overrides; the lock was generated with npm 12 because npm 11
  ignores overrides and `npm ci` replays the resolved versions).
- **Test runner consolidation.** Unit and handler-integration tests are
  automatically discovered and run in one Node process with
  contract-faithful test adapters for the small Pi SDK runtime surface they
  exercise; `test:serial` remains the real-SDK, process-isolated
  compatibility path. `tests/e2e/extension.test.ts` is replaced by
  `tests/integration/extension.test.ts` (the handler-level integration suite
  drives the actual registered tools with an auditor fixture).

### Fixed

- **Provider-error turns no longer auto-continue.** A turn/run whose
  assistant message has `stopReason: "error"` (provider failure or empty
  terminal response) no longer queues a goal auto-continuation — previously
  a single failed hidden checkpoint could become an unbounded
  checkpoint/error retry storm. Accounting and display reconciliation still
  run; only the continuation queue is suppressed (`goal-events.ts`, danim47c
  pattern).
- **Escape is owned by the active goal dialog.** While any goal-owned modal
  is open (questionnaire, task-list confirmation, goal settings, goal
  picker/focus, task-list overlay, audit escape dialog), Escape closes the
  dialog and never pauses the goal — the global Escape-to-pause handler
  yields via a modal depth counter (`enterGoalModal`/`exitGoalModal` in
  `try/finally`, bn-l pattern). Previously only the audit escape dialog was
  guarded, so Escape in a proposal or settings dialog could pause the running
  goal before the dialog processed it.
- **Usage/accounting no longer lost on revision conflicts.** `persist()` on
  a revision conflict (another process wrote the goal) now merges the local
  session's additive token/time delta onto the disk record and advances its
  revision, instead of silently dropping the update. The disk's authoritative
  fields (objective, tasks, status) are preserved; usage stays monotonic and
  is never double-counted.
- **`/goal-settings` redesign.** The settings menu is sectioned (Goal
  behavior / Task tracking / Completion auditor); the auditor provider/model
  rows open a searchable model picker (current-session/default entry,
  authenticated models with a ✓ marker on the exact current selection, and
  an advanced manual `provider/model` entry); thinking level is a selector;
  the auditor enable/disable row reads "auditor disabled". Provider-only
  auditor configuration is now refused with a clear error instead of
  silently picking the first available model (ll01 pattern).
- **Goal questionnaire viewport churn (taller-than-screen proposals).**
  Closing a questionnaire whose opened frame exceeded the terminal height
  triggered pi-tui's generic shrink full-render
  (`\x1b[2J\x1b[H\x1b[3J`), erasing terminal scrollback and leaving the
  viewport at the top, so the window took ~10s to scroll back to the bottom.
  `runGoalQuestionnaire` now bounds its render to the terminal height with a
  tail slice (`max(10, rows − pre-dialog frame + 1)`; only engaged with real
  TUI dimensions): the opened frame never exceeds the screen, so there is no
  shrink full-render — no 2J/3J, no viewport jump — while content that fits
  renders exactly as before (383ae52). Tradeoff for taller-than-screen
  dialogs: the tail (options/footer + last content) stays in view; the
  dialog head is not written to the buffer.
- **Terminal scrolling back down while reading a goal dialog.** With the
  dialog open and the user scrolled up to read the proposal, the viewport
  snapped back to the bottom “after X seconds”: pi's working spinner ticks
  every ~80ms and each tick rewrites its line (~44 bytes), and any output
  while scrolled up snaps the viewport to the bottom in iTerm2/Ghostty/kitty
  (default behavior). The goal dialogs (questionnaire, task-list
  confirmation, escape dialog) now pause the spinner for their duration
  (`setWorkingVisible(false)` on open, `setWorkingVisible(true)` on
  close/dispose) — measured 0 bytes per tick afterwards, so reading the
  proposal in scrollback is undisturbed. No-op in headless contexts.
- **Programmatic before/after test:**
  `experiments/scroll-repro/before-after-churn.mjs` drives the real
  `runGoalQuestionnaire` through the real pi-tui renderer with the real pi
  frame layout (header, chat, status-with-spinner, editor, footer) and
  reports open/nav/close scrolls, 2J/3J emissions, post-close viewport
  position, scrollback content, and the bytes emitted by five working-spinner
  ticks while the user is scrolled up reading the dialog; `--expect-fixed`
  asserts the fixed behavior (exit 0: no 2J/3J anywhere, no periodic output,
  fits scenario stays 0-churn).

- **Persisted lifecycle status is authoritative.** The paused `&&`
  autoContinue `=>` active migration is deleted: a persisted paused record
  (including the legacy `{status:"paused", autoContinue:true}` case) stays
  paused through every read, markdown parse, and session restore.
  `autoContinue` is an execution preference and never rewrites status.
- **Disabled-auditor completion is reachable.** `settings.disabled: true` is
  an explicit user-owned setting that skips the auditor, records
  `audit_skipped`, and completes through the normal deferred-completion path
  — no model-only bypass field. All successful completion commits
  (audit-approved, globally disabled, legacy per-goal skip, Escape bypass)
  share one transaction helper.
- **Disk-fresh task transactions.** `update_goal_task` reconciles the
  focused record, validates the focus token, loads the task from the
  disk-refreshed clone, validates the transition against it, and updates only
  that task's path, returning typed failures for
  removed-task/task-list races. Concurrent external task edits survive unless
  the operation changes the same task.
- **Structural task replacement clears omitted fields.** Matching task ids
  preserve only runtime progress (status, evidence, completion/skip
  timestamps, skip reason); omitted structural fields (verification contract,
  lightweight flag, children, parentage) are cleared, not inherited.
- **Token budget hardening.** `token_budget` is a positive safe integer in
  the schema and at runtime; fractional, zero, negative, infinite, and unsafe
  values are rejected live and normalized to absent when persisted.
- **Ledger vocabulary and diagnostics.** Reopening a task writes
  `task_reopened` (the old synthetic `task_skipped` unskip reason still reads
  back); `appendGoalEvent` returns a discriminated result and every
  GoalService ledger loop routes failures through an observable
  `onDiagnostic` hook without rolling back the authoritative state write.
- **Fixed three/five tool profile.** `installGoalToolProfile` installs
  exactly five goal tools with tasks enabled, exactly three when disabled,
  only at session start and on `disableTasks` settings toggles; lifecycle
  transitions never add/remove/restore goal tools and ordinary pi work tools
  are never touched.

### Removed

- **Hidden tool shims and legacy command routing:** the `complete_goal`,
  `pause_goal`, `abort_goal`, `propose_goal_tweak`, `propose_task_list`,
  `complete_task`, `skip_task`, and `step_complete` tool registrations are
  gone from the active surface; the `/goals`, `/goals-set`, `/sisyphus-set`,
  and `/goal-abort` command registrations are gone. The drafting tools
  (`goal_question`, `goal_questionnaire`, `propose_goal_draft`) live only
  inside the transient drafting profile, and the restored `/goal-status` is a
  read-only command. Old goal-file and ledger readers
  (`readActiveGoalPool`, `readGoalLedger`, `mergeGoalPromptFromDisk`,
  `latestAuditorResultForGoal`, `normalizeGoalRecord`) remain for
  backward-compatible reads of existing data. See the README “Command
  migration” and “Tool migration” tables.
- Obsolete abort/pause/completion-summary policy builders.

---

## [0.21.0] — 2026-08-03

### Added

- **`/goal-unfocus` command:** Detaches the current session from its focused goal,
  stops or aborts that session's continuation and in-flight goal work, and records a
  session-local null focus entry with reason `unfocused` without pausing, modifying,
  archiving, or writing a focus event for the shared goal in `.pi/goals/`. Pending
  audits and confirmation flows revalidate session focus before applying results.

### Documentation

- Clarified that `autoSelectSingleGoal: false` keeps focus—not the shared project goal
  files—session-scoped.

## [0.20.1] — 2026-08-03

### Fixed

- **Republished to match merged main:** The 0.20.0 npm tarball was built from the
  integration branch before the merge and omitted the local main line changes
  (`propose_goal_tweak` tasks parameter with inheritance and box-drawn display,
  `renderConfirmationTasks` refactor, deferred `syncGoalTools`, test/CHANGELOG updates).
  0.20.1 ships the full merged tree at `origin/main` (merge commit 3274063), including
  all five integrated PRs (#4-#8).

## [0.20.0] — 2026-08-03

### Added

- **`autoSelectSingleGoal` setting (opt-in single-open auto-focus):** Sessions now start
  unfocused by default so goals stay session-scoped when multiple sessions share the same
  `.pi/goals/` directory (e.g. an Obsidian vault). Set `autoSelectSingleGoal: true` in
  `.pi/pi-goal-x-settings.json` (or via `/goal-settings`) to restore the previous behavior
  where a single open goal is auto-focused when no focus entry exists. (PR #4)

### Fixed

- **Terminal scrollback preserved while goals are active:** Removed the private 1-second
  status-refresh timer that forced TUI redraws (`ui.setStatus` + widget update), which
  pulled users out of terminal scrollback while reviewing long goals. The widget still
  catches up on natural renders. (PR #5)

- **Completion auditor lost Cursor / extension-provider auth on pi 0.81+:** Nested
  `createAgentSession` for the independent auditor still passed `modelRegistry`, but pi
  0.81+ only accepts `modelRuntime`. Combined with the auditor's empty resource loader
  (no `pi-cursor-sdk`), that built a fresh runtime without the registered `cursor` provider
  and failed with `No API key found for cursor` even when `auth.json` had a Cursor API key.
  The auditor now reuses the parent session's ModelRuntime (via `modelRegistry.runtime`)
  while still passing `modelRegistry` for older SDKs. (PR #6)

- **Goal state no longer appended to the session on every persistence event:** Full goal
  snapshots were duplicated into the session JSONL on every update, which could bloat a
  multi-day session to hundreds of MB and exhaust the heap. Goal files under `.pi/goals/`
  remain authoritative; legacy snapshot reads are kept for migration. (PR #7)

- **`syncGoalTools()` deferred out of top-level extension load:** It now runs in
  `session_start`, eliminating the spurious "Extension runtime not initialized. Action
  methods cannot be called during extension loading" error logged on every session start.
  No behavior change — `before_agent_start` already re-syncs before every real turn. (PR #8)

## [0.19.0] — 2026-06-14

### Added

- **propose_goal_tweak: tasks parameter, inheritance, and box-drawn task display:**
  `propose_goal_tweak` now accepts an optional `tasks` parameter (same schema as
  `propose_goal_draft`). When omitted, the current goal's task list is inherited
  automatically. The confirmation dialog displays the task list in a box-drawn
  format (`┌─ TASKS ──┐`) matching `propose_goal_draft`. The drafting prompt
  surfaces the current task list and instructs the agent to edit inherited content
  directly rather than rewriting from scratch. Task validation (subtask depth)
  is applied. Tasks are persisted on the goal record when confirmed. (6 tests,
  390 total pass.)

### Refactored

- **DRY shared confirmation rendering:** Extracted `formatModeLabel`,
  `formatPrefixedLines`, `formatSection`, and `renderConfirmationTasks` helpers
  from the duplicated inline rendering in `buildDraftConfirmationText` and
  `buildTweakConfirmationText`. `goal.ts` now imports `renderConfirmationTasks`
  from `goal-draft.ts` instead of defining its own local copy. `buildDraftConfirmationText`
  shrank 44% (16→9 lines), `buildTweakConfirmationText` shrank 70% (56→17 lines).

## [0.18.10] — 2026-06-12

### Fixed

- **syncGoalTools deferred from top-level to session_start:** Removed the top-level
  `syncGoalTools()` call that fired during extension loading, before the runtime was
  initialized. This was the cause of the "Extension runtime not initialized. Action
  methods cannot be called during extension loading" error. `syncGoalTools()` is now
  called inside the `session_start` handler, after `loadState()`. Added an e2e test
  that verifies no `getActiveTools()` calls occur during extension registration and
  that the call only fires after `session_start`.

## [0.18.9] — 2026-06-10

### Fixed

- **turnSeq scoping for turnStoppedFor:** Added a per-turn generation counter so stale
  turn-stop markers from prior turns or session resumes cannot accidentally block an
  active goal's tool calls. A new `advanceTurnSeq()` function increments the counter at
  the start of each turn; `currentTurnStoppedGoalId()` returns the stopped goal only if
  its sequence matches the current turn.

- **Stale continuation checkpoint guards:** Added `checkpointGoalId` tracking and
  `isActionableContinuationGoal()` to prevent work tools from executing when a queued
  continuation fires for a goal that has been paused, cleared, or replaced. The
  `before_agent_start` handler now reconciles from disk and aborts the turn for stale
  checkpoints. The `tool_call` handler also blocks work tools mid-turn when a stale
  checkpoint is detected.

  These changes incorporate selected improvements from PR #1 by codewithkenzo.

## [0.18.8] — 2026-06-10

### Changed

- **README restructured for user-facing clarity:** Merged "What's different from upstream" and
  "What it provides" into a single 13-item headline Features section placed at the top of the
  document. The fork context is condensed to a one-paragraph note below Features. Stale
  `update_goal` references replaced with `complete_goal`. The rest of the document (Install,
  Quick start, Commands, etc.) is preserved unchanged.

## [0.18.7] — 2026-06-07

### Fixed

- **Lifecycle tools now reliably visible for active goals with task lists:** Two root
  causes were identified and fixed:

  1. **`turn_start` did not sync tools** — The `turn_start` handler reset per-turn flags
     but never called `syncGoalTools()`. Tools were only synced later in
     `before_agent_start`, creating a gap where the system prompt could be built with
     stale tools. Added `syncGoalTools()` to `turn_start`.

  2. **Non-progress research tools blocked lifecycle tools** — The `tool_call` handler
     set `turnStoppedFor` for any non-progress tool call (e.g., `web_search`,
     `code_search`, `fetch_content`). This blocked ALL subsequent tool calls including
     `complete_task` and `complete_goal`. The `goalWorkToolCalledThisTurn` flag already
     prevents infinite continuation chains; `turnStoppedFor` is only needed for
     post-stop commands (pause/abort/complete). Removed the problematic `else` branch.

### Added

- **4 new tests for lifecycle tool reliability:**
  - `active goal with task list exposes all lifecycle tools`
  - `active goal with task list shows correct tools across multiple turns`
  - `complete_task tool executes and stays active after marking tasks done`
  - `turn_start re-syncs active tools after external removal`

## [0.18.6] — 2026-06-05

### Fixed

- **Esc → "keep working on goal" now pauses the goal:** When the user presses Escape
  during a completion audit and selects "continue working," the goal is paused
  (status → "paused") instead of staying active. The agent stops and waits for the
  user to manually resume via `/goal-resume`, preventing confusing auto-continuation.
  `turnStoppedFor` is also set to block subsequent tool calls in the same turn.

- **Noisy audit-escape notifications removed:** The `ctx.ui.notify("Audit skipped by
  user.", "warning")` call in `abortAudit()` is removed. The "continue working"
  branch no longer sends a `pi.sendMessage()` with audit-skipped content or returns
  "Resume working toward the goal." — it returns a clean "Goal paused" message
  instead.

### Added

- **Tests for escape dialog wiring:** 3 new tests verify `complete_goal` has the
  `confirmBypassAuditor` parameter, the `tool_call` handler is registered, and the
  escape dialog handler paths are wired.

## [0.18.5] — 2026-06-02

### Fixed

- **`syncGoalTools` error during extension loading:** Removed `syncGoalTools()` call from
  `loadState()` (called by `session_start` and `session_tree` handlers) to prevent
  "Extension runtime not initialized" error when the runtime hasn't finished binding yet.
  The first tool sync now happens in `before_agent_start`, which fires after the runtime
  is fully initialized.

### Changed

- **Tests updated for new lifecycle flow:** Four tests in `goal-tool-visibility.test.ts`
  updated to invoke `before_agent_start` after `session_start`, matching the new lifecycle
  ordering where `session_start` loads state but does not sync tools.

## [0.18.4] — 2026-05-31

### Added

- **Task list overlay (`Ctrl+Shift+T`)** — a scrollable modal overlay showing all tasks for open goals, triggered by `Ctrl+Shift+T`. Includes status icons (✓ complete, ◌ pending, — skipped), tree branch lines for subtasks, scroll indicators (▴/▾), keyboard navigation (↑↓/jk/PgUp/PgDn/Home/End), and Esc/Enter to dismiss. All styling uses TUI theme colors. (`extensions/widgets/task-list-overlay.ts`)

- **Default to current goal, 'a' toggle** — the overlay now defaults to showing only the focused goal's tasks. Pressing `a` toggles between "current goal" and "all open goals" views. Footer shows context-sensitive hint ("show all" / "show current"). Scroll position resets on toggle. (`extensions/widgets/task-list-overlay.ts`)

- **Text wrapping for long titles** — `wrapTextWithAnsi` replaced truncation in the overlay. Task titles and goal headers wrap at word boundaries with continuation-line indentation. Goal status labels overflow to their own dim line when the title is long. (`extensions/widgets/task-list-overlay.ts`)

- **Lifecycle tool visibility tests** — comprehensive test suite in `tests/goal-tool-names.test.ts` (94 new tests) covering all status × phase combinations for goal lifecycle tools (pause, complete, abort, propose_goal_tweak, propose_task_list, complete_task, skip_task). `tests/goal-tool-visibility.test.ts` (391 new tests) covers lifecycle event-driven tool visibility.

### Fixed

- **`syncGoalTools` bare `try-catch`** — the catch block in `syncGoalTools` was silently swallowing errors from `getActiveTools()` and subsequent `addTool`/`removeTool` calls. Replaced with a logging catch and added a defensive `Array.isArray` guard on the `getActiveTools()` return value so type mismatches (e.g., `Map` instead of `string[]`) don't corrupt tool state.

- **e2e mock tool tracking** — `getActiveTools()` in the e2e mock was returning a `Map` instead of `string[]`, and `setActiveTools` was a no-op, preventing `syncGoalTools` from properly tracking lifecycle tool visibility. Fixed to return `string[]` and update internal state.

## [0.18.3] — 2026-05-30

### Fixed

- **`addWrappedPipe` overflow in questionnaire** — `addWrappedPipe` in `goal-questionnaire.ts` was wrapping content at the full terminal width then prepending `│   ` (4 visible chars) to continuation lines, causing a terminal-width overflow crash (visibleWidth > safeWidth). Fixed by wrapping at `safeWidth - pipeWidth` so continuation lines with the pipe prefix stay within bounds.

- **Escape dialog header overflow** — the header text `"Audit interrupted by Escape  (continue = default)"` (53 visible chars) was not truncated to `innerWidth` at narrow terminal widths, causing overflow. Fixed by adding `truncateToWidth()` to the header line.

### Added

- **Overflow regression tests** (`tests/overflow-regression.test.ts`) — 20 new tests covering the `addWrappedPipe` fix at every width 20-120, with styled ANSI content, CJK wide characters, mixed content, single long words, exact wrap boundaries, whitespace handling, minimum width, and the exact crash scenario reproduction. Also covers `truncateToWidth` safety net at every width 1-120, with ANSI codes, and CJK chars.

- **Escape dialog overflow regression tests** (`tests/goal-escape-dialog.test.ts`) — parameterized tests at widths 50/60/70/80/90/109 asserting no rendered line exceeds the terminal width.

- **Widget overflow regression tests** (`tests/goal-widget.test.ts`) — parameterized widget safety net tests at widths 50/70/100/109/120, auditor progress crash regression, and unfocused widget with 38 open goals at width 109.

## [0.18.2] — 2026-05-29

### Changed

- **Co-proposal prompt guidance** — the drafting protocol in `goal-draft.ts` and the continuation prompt in `goal-prompts.ts` now instruct agents to include the task list in the `tasks` parameter of `propose_goal_draft` when the objective decomposes into milestones. The old guidance encouraging `propose_task_list` after goal confirmation has been removed.

## [0.18.1] — 2026-05-29

### Fixed

- **TUI crash guard** — pi-tui differential render no longer throws a fatal error when a line's visible width exceeds terminal width. Both the incremental render path and the full-redraw path now truncate overflowing lines with `truncateToWidth()` instead of crashing.
- **Widget safety net** — `GoalWidgetComponent.render()` post-processes every line and truncates any that exceeds the render width, defending against widget edge cases that could bypass per-line truncation.

### Added

- **Regression test** — `goal-widget.test.ts`: "GoalWidgetComponent safety net truncates any line exceeding width" asserts that rendering at width 50 with extreme-length content produces no line with `visibleWidth > 50`.

## [0.18.0] — 2026-05-29

### Added

- **Hidden TUI debug mode** — Ctrl+Shift+X toggles a debug panel in the goal widget with raw goal field display, task tree summary, and legend. Ctrl+Shift+N creates/removes a test goal (writes to `.pi/goals/debug/`), Ctrl+Shift+T injects sample tasks, Ctrl+Shift+R starts a mock completion audit, and Ctrl+Shift+O opens the proposal confirmation dialog with a realistic proposal built from typed `GoalTask[]` objects through the real rendering pipeline.
- **`addWrappedPipe` helper** — pipe-prefixed (`│   `) lines that wrap now prepend `│   ` to every continuation line so wrapped text stays inside the ASCII box.
- **Task checkbox detection inside pipe sections** — `│   [x] t1: ...` lines are now properly detected as task checkboxes (not misinterpreted as key-value pairs) and render with per-status coloring inside the box.

### Changed

- **MAX_CONTEXT_LINES removal** — the 12-line truncation cap (`MAX_CONTEXT_LINES = 12`) is removed from `goal-questionnaire.ts`. The full proposal is now visible without truncation. Replaced `addContextWrapped` with `renderContextLines` that renders every line with per-line styling.
- **Enriched confirmation dialog** — `buildDraftConfirmationText` and `buildTweakConfirmationText` now emit `─── Section Name ───` markers that `renderContextLines` converts to full-width box-drawing borders (`┌─ Section Name padding─┐`). Task checkbox items get per-status coloring (`[x]` success green, `[ ]` warning yellow) with item titles in muted. Goal structure lines (`=== Goal ===`, `Objective:`, `Success criteria:`, `Boundaries:`, `Constraints:`, `Verification contract:`, `If blocked:`) are detected and styled as accent.
- **Pipe prefix for all objective content** — `buildDraftConfirmationText` and `buildTweakConfirmationText` now prefix every objective line with `│   ` (except lines already starting with `│`). Task checkbox lines and box-drawing borders inside the objective text now appear inside the ASCII box with consistent indentation.
- **Debug proposal task lines** — `renderDebugTaskLines` output in the debug Ctrl+Shift+O dialog is now prefixed with `│   ` to match the box layout.

## [0.17.0] — 2026-05-29

### Added

- **`auditorEnabled` in questionnaire results** — `runGoalQuestionnaire` accepts an optional `auditorToggleInit` parameter and returns `auditorEnabled` in the result object. The confirmation dialog shows an "Auditor enabled/disabled" toggle indicator.
- **Per-goal `skipAuditor` field** — users can toggle the auditor off or on during goal confirmation. The choice is persisted on the goal record as `skipAuditor: true/false`. `complete_goal` skips the audit when `skipAuditor` is true on the target goal.
- **`isAuditorEnabledByDefault`** — new helper in `goal-settings.ts` that returns `true` unless `disabled: true` in the settings file or the `PI_GOAL_SETTINGS_FILE` env var.
- **Recursive duplicate task ID detection** — `checkDuplicateTaskIds` recursively validates all task IDs across the entire tree, preventing collisions between parent/subtask or sibling subtasks. Added to `validateTaskListProposal`.

### Changed

- **Task section appears first in draft context** — when both a goal objective and task list are proposed together, the task summary section appears FIRST in the context so it stays visible even when dialog context was previously capped.
- **`findTaskInTree` for task operations** — `validateTaskCompletion` and `validateTaskSkip` now use `findTaskInTree` instead of flat array lookup, enabling subtask tree operations.
- **Allow re-skipping already-skipped tasks** — `validateTaskSkip` no longer rejects already-skipped tasks, enabling toggle behavior.
- **Prompt wording cleanup** — `complete_goal` prompt guidance trimmed to remove redundant phrasing.
- **`complete_goal` status default** — `status=complete` is now the default when `status` parameter is omitted.
- **Audit flow with per-goal toggle** — when `skipAuditor` is true on a goal, the audit is skipped during `complete_goal` and a ledger event `audit_skipped` is appended.

### Fixed

- **Dialog failure fallback** — `showProposalDialog` catches errors in interactive mode and notifies the user; creation fails closed and never auto-creates a goal on dialog failure.

## [0.16.1] — 2026-05-28

### Added

- **Escape-to-skip audit** — pressing Escape during an auditor run now aborts it and completes the goal immediately. The skip is recorded in the ledger with the reason `user_aborted` and auditor model metadata.
- **Audit progress widget** — the TUI shows a spinner, progress bar, step labels, current tool, and output lines while the auditor runs.
- **Audit abort detection** — the auditor detects aborts from both exceptions and `session.prompt()` returning after an abort signal, preventing stuck goals or ghost states.
- **COMPLETED status for Sisyphus** — completed Sisyphus goals now show a `COMPLETED` status label instead of a generic complete indicator.
- **Multi-session focus isolation** — goal focus data uses `goalFocusDetails` which includes the goal id and reason but not full balance data, preventing cross-session focus leakage.

### Fixed

- Fixed a merge bug where `propose_task_list` could produce a duplicate task list when called during a continuation.

## [0.16.0] — 2026-05-28

### Added

- **TUI Escape dialog during audit** — pressing Escape during a completion audit now shows a TUI confirmation dialog with two options: "Mark complete without audit" (bypasses auditor, marks goal complete immediately, agent receives structured message) and "Continue working" (skips audit, agent resumes). Replaces the old agent-mediated "Use goal_question" pattern.
- **`showEscapeDialog()` widget** — new `extensions/widgets/goal-escape-dialog.ts` with headless fallback.

### Changed

- **Goal prompt updated** — no longer instructs the agent to handle Escape via goal_question; describes the automatic TUI dialog instead.

## [0.15.1] — 2026-05-28

### Fixed

- **Error messages referencing old file** — four user-facing messages in goal.ts no longer mention `.pi/goal-settings.json` (now say "settings").
- **README stale reference** — feature bullet now points at `.pi/pi-goal-x-settings.json`.
- **Cleaned up orphaned file** — removed stale `.pi/goal-auditor.json` from disk.

## [0.15.0] — 2026-05-28

### Changed

- **Unified settings file** — all settings now live in a single `.pi/pi-goal-x-settings.json` file instead of two separate files. The unified file includes `disableTasks`, `disableContracts`, `subtaskDepth`, `provider`, `model`, `thinkingLevel`, and `disabled`. Clean break: old `.pi/goal-settings.json` and `.pi/goal-auditor.json` files are no longer read. Users must manually merge into the new file.
- **`loadGoalSettings` replaces `loadGoalAuditorConfig`** — the auditor now reads its config (provider, model, thinkingLevel, disabled) from the unified settings file via `loadGoalSettings()`. Old individual `loadGoalAuditorConfig`, `loadGoalAuditorFileConfig`, `saveGoalAuditorFileConfig`, `parseGoalAuditorConfig`, and `goalAuditorConfigPath()` functions removed from `goal-auditor.ts`.
- **Auditor env vars removed** — `PI_GOAL_AUDITOR_PROVIDER`, `PI_GOAL_AUDITOR_MODEL`, and `PI_GOAL_AUDITOR_THINKING_LEVEL` removed. Replaced with single `PI_GOAL_SETTINGS_FILE` env var that points at an alternative settings file path (relative to cwd or absolute). `PI_GOAL_DISABLE_TASKS` and `PI_GOAL_DISABLE_CONTRACTS` remain unchanged.
- **`/goal-settings` TUI updated** — now shows all settings in one list (disabled, provider, model, thinking_level, subtaskDepth, disableTasks, disableContracts) instead of a separate auditor-only sub-menu.

## [0.14.0] — 2026-05-28

### Added

- **Unified goal + task acceptance** — `propose_goal_draft` accepts an optional `tasks` array parameter (full task list structure). The confirmation dialog shows the goal objective AND proposed task list together in a single rich TUI view with box-drawing panel (`┌─ TASKS ───┐`), section headers, and hierarchical indentation for subtasks. One confirmation (single enter press) creates both the goal and its task list atomically. Backward compatible: existing `propose_task_list` flow unchanged.
- **Recursive sub-task system** — `GoalTask` type gains optional `subtasks?: GoalTask[]` (recursive — sub-tasks are full task records with id, title, status, evidence, completedAt, verificationContract, and their own subtasks). `GoalSettings` gains `subtaskDepth?: number` field (default 1) in `.pi/goal-settings.json`. Depth validation/policy in `goal-policy.ts` enforces the limit at all proposal points. `lightweightSubtasks?: boolean` flag allows parent completion without child enforcement.
- **Depth-validated proposal flow** — subtask depth is validated BEFORE showing the confirmation dialog (moves pre-dialog to match `propose_task_list` behavior). `findSubtaskDepthViolation` and `validateTaskListProposal` used in both `propose_goal_draft` and `propose_task_list`.
- **Subtask enforcement on complete/skip** — `complete_task` rejects when a task has pending full subtasks (`checkSubtasksComplete`). `skip_task` cascades skip to all child subtasks (`skipAllSubtasks`). Both use `findTaskInTree`/`updateTaskInTree` helpers.
- **Hierarchical task display** — `taskListBlock` in prompts renders subtask trees with indentation via `renderTaskTree`. `buildTaskSummary`/`taskSummaryBlock` recursive. Widget (`goal-widget.ts`) counts subtasks recursively in `countFlatTasks` and finds next pending task via BFS `findFirstPending`.
- **Scroll fix for proposal dialogs** — `runGoalQuestionnaire` suppresses hardware cursor during dialog (`setShowHardwareCursor(false)`) to reduce ~60fps ANSI cursor-positioning writes that fight manual scrolling. Cursor restored on dialog close. Affects `propose_goal_draft`, `propose_task_list`, and all goal questionnaire dialogs.
- **E2E test coverage** — unified acceptance flow (goal creation + task list + subtasks + verification contract, disk round-trip verified) and scroll fix (headless dialog path exercises cursor operations).
- **Subtask normalization/roundtrip** — `normalizeTaskList`, `normalizeTaskItem`, and `cloneGoal` handle recursive subtask structures.
- **Subtask depth edge cases** — tests for depth below 1, non-integer, negative, and missing config file defaults.

### Changed

- **`subtaskDepth` default is 1** — one level of nesting (tasks → subtasks). Set via `.pi/goal-settings.json`. No config file means default 1.

## [0.13.0] — 2026-05-28

### Added

- **Verification contract system** — goals and individual tasks can now define a `Verification contract:` section specifying what verification evidence is required before completion, enforced at both the prompt and tool level. Key properties:
  - **`Verification contract:` section** — when drafting a goal (via `propose_goal_draft` or `/goals-set`/`/sisyphus-set`), include a `Verification contract: <description>` section in the objective. The contract is extracted, stored on the goal record, and stripped from the visible objective text.
  - **`complete_goal` `verificationSummary`** — the old optional `testResults` parameter is replaced with a required `verificationSummary` (plain text). If the goal has a contract, the call is rejected unless `verificationSummary` is non-empty.
  - **Per-task contracts** — `propose_task_list` supports an optional `verificationContract` per task. `complete_task` gains an optional `verificationSummary` parameter; if the task has a contract, the summary is required.
  - **Prompt hardening** — `goalPrompt` and `continuationPrompt` include a VERIFICATION CONTRACT section instructing the agent to provide evidence against every contract item before calling `complete_goal`/`complete_task`.
  - **Auditor integration** — the auditor receives both the `verificationContract` and `verificationSummary` and cross-checks the agent's claims against real artifacts.
  - **Backward compatible** — goals/tasks without a `Verification contract:` section work exactly as before.

### Changed

- **`complete_goal` `testResults` removed** — fully replaced by `verificationSummary`. The deprecated `AuditorTestResults` interface is deleted; `AuditorVerificationEvidence` is the only interface used.
- **`buildGoalAuditorPrompt`** — now accepts `verificationSummary` instead of `testResults`; renders `<verification_summary>` and `<verification_contract>` blocks instead of `<test_evidence>`.

## [0.12.0] — 2026-05-27

### Added

- **Task list system** — goals can now include a structured task list with `propose_task_list`, `complete_task`, and `skip_task` tools. Key properties:
  - **`propose_task_list`** — agent proposes a task list to the user via a Confirm / Continue Chatting dialog (mirrors `propose_goal_draft` pattern). Stops the turn. Merges with existing tasks, preserving statuses of matching IDs.
  - **`complete_task`** — marks a task complete with optional evidence (≤200 chars). Does **not** stop the turn, allowing the agent to continue work.
  - **`skip_task`** — marks a task skipped with a required reason. Does **not** stop the turn.
  - **`complete_goal` task gate** — when `blockCompletion: true` and pending tasks exist, `complete_goal` surfaces a soft guard warning rather than blocking outright. The gate is prompt-level only; the agent can still complete.
  - **Ledger events** — `task_list_set`, `task_complete`, `task_skipped` events recorded for full traceability.
  - **Serialization** — tasks persisted as `## Tasks` markdown section in goal files with `[x]`/`[ ]`/`[~]` markers, evidence, skip reasons, and `blockCompletion` comment.
  - **Prompt injection** — `taskListBlock` renders the active task list in both `goalPrompt` and `continuationPrompt`, including the TASK GATE warning when `blockCompletion` is enabled and pending tasks exist.
  - **Widget display** — heading shows `N/M tasks`; body shows the next pending task or `All tasks complete`.
  - **Auditor integration** — task summary block included in auditor prompt's `<goal_details>`.
  - **Optional** — goals without a `taskList` work exactly as before.

### Changed

- **`update_goal` renamed to `complete_goal`** — the completion tool is now named `complete_goal` to make its sole purpose unambiguous (marking the goal complete). The old name `update_goal` sounded generic and tempted agents to call it when work was unfinished. Prompt guidelines on the renamed tool were tightened: added "Do NOT call complete_goal if any work remains, even if substantial progress was made." All internal references, tests, prompts, and documentation updated.

## [0.11.0] — 2026-05-27

### Removed

- **`apply_goal_tweak` fully removed** — replaced with `propose_goal_tweak`, a confirmation-dialog tool that mirrors `propose_goal_draft` exactly. The old `apply_goal_tweak` (which applied tweaks inline without user confirmation) is deleted entirely from source: constant, registration, imports, handler, and all references. The `/goal-tweak` flow now shows a Confirm / Continue Chatting dialog before applying the revision.

### Added

- **`propose_goal_tweak` tool** — registered alongside `propose_goal_draft`, available exclusively during `/goal-tweak` drafting. Uses `showProposalDialog()` and `buildTweakConfirmationText()` to present the current objective, change summary, and proposed new objective. On Confirm: writes the new objective, clears drafting state, terminates the turn. On Continue Chatting: keeps drafting active for further refinement.
- **Comprehensive test coverage** — 13 new tests across three layers:
  - Unit: `buildTweakConfirmationText` renders normal/sisyphus modes and edge cases (3 tests).
  - Integration: tool registration, schema validation, rejection gates (no goal set, no `/goal-tweak` flow), prompt guidelines, renderCall/renderResult (11 tests).
  - E2E: real `pi --fork --mode json` test verifying `propose_goal_tweak` is rejected without an active `/goal-tweak` drafting flow (1 test).
  - Total test count: 143 tests (up from 131), all passing, TypeScript zero errors.

### Changed

- **`/goal-tweak` notification** now says "started a `/goal-tweak` flow on `{objective}` — I'll draft the change and propose the revision for you to Confirm." reflecting the new confirmation pattern.
- **`syncGoalTools()` and `fullGoalToolVisibility()`** — `propose_goal_tweak` shown during tweak drafting, hidden otherwise. Removed dead `draftingHiddenWorkTools` constant referencing `TWEAK_APPLY_TOOL_NAME`.
- **`goalTweakDraftingPrompt`** guides the agent to use `propose_goal_tweak` with confirmation dialog.
- **Test assertions updated** in `goal-tool-names.test.ts`, `goal-draft.test.ts`, `goal-update-objective.test.ts`, `goal-prompts.test.ts` — all references to `apply_goal_tweak` / `TWEAK_APPLY_TOOL_NAME` replaced with `propose_goal_tweak` / `PROPOSE_TWEAK_TOOL_NAME`.

---

## [0.10.2] — 2026-05-26

### Removed

- **`updatedObjective` from `update_goal`** — the goal objective can no longer be changed through `update_goal`. The parameter is removed from the schema, `additionalProperties: false` enforces strict rejection of unknown params, and the Phase 1 handler block that processed it is deleted. Objective changes now go exclusively through `apply_goal_tweak`, gated behind user-initiated `/goal-tweak`.

### Changed

- **`update_goal` error message** — simplified to: `"update_goal requires status=complete when marking a goal complete."` (no more branching on `updatedObjective` vs `status`).
- **Prompt guidelines** — `update_goal` prompt, `goalPrompt()`, and `continuationPrompt()` now state the goal objective is **immutable** and instruct the agent to ask the user to run `/goal-tweak` to revise it.
- **Test coverage** — old quick-sync/combined e2e tests replaced with schema-rejection and completion-only mock-pi tests. 2 new source-inspection unit tests verify `additionalProperties: false` and absence of `updatedObjective`.
- **Docs** — `README.md` rewritten ("Goal objective is immutable" section). Agent and chain docs (`e2e-test-runner.md`, `e2e-test.chain.md`) cleaned up.

---

## [0.10.1] — 2026-05-26

### Added

- **`testResults` attestation** — the executor can pass structured test evidence (`exitCode`, `suiteName`, `output`, `timestamp`) via `update_goal({testResults})`. The auditor receives it as a `<test_evidence>` block and is instructed to check it before re-running test suites, skipping redundant re-runs.
- **Full test coverage for `testResults`** — 6 unit tests covering rendering of full/minimal/null evidence blocks, multi-line output indentation, non-passing exit codes, and the checklist instruction to check evidence before re-running. 1 integration test verifying the handler accepts `testResults` without error.

### Changed

- **`buildGoalAuditorPrompt` checklist renumbering** — when `testResults` is provided, the checklist has 5 items (with step 3 about checking test evidence). Without it, the checklist has 4 items (no evidence step), ensuring step numbers always align.

---

## [0.10.0] — 2026-05-26

### Added

- **Auditor progress visibility** — the auditor agent now has a `report_auditor_progress` tool to report its current step label (e.g. "Inspecting files...") and completion percentage at natural phase boundaries. The prompt instructs the model to use it at starting → inspecting → verifying → evaluating → reporting phases.
- **Progress bar widget** — when the auditor reports progress, the TUI widget renders a progress bar (`[████░░░░] 40%`) alongside the step label, giving the user a clear visual sense of completion.
- **Thinking phase awareness** — silent thinking phases (model reasoning without tool calls) are now detected via `thinking_start`/`thinking_end` stream events. The widget shows a distinct `⟡ thinking...` label with elapsed time and hides the Esc-to-skip hint during thinking.
- **`AuditorProgress` / `AuditorWidgetProgress` types** — extended with optional `label` and `percentage` fields for the progress tool and widget.
- **Widget tests for progress bar** — 5 new tests covering progress bar rendering at 0%/40%/100%, thinking phase display, step labels, undefined-percentage fallback, and narrow-width boundaries.

### Changed

- **`runGoalCompletionAuditor`** now passes the `report_auditor_progress` tool via `customTools` to the auditor agent session. Initial progress ("Starting audit..." / 0%) is emitted before the session starts. The `buildGoalAuditorPrompt` includes a "Progress reporting:" section with usage examples.
- **`renderAuditorWidgetLines`** — enhanced to display step label, progress bar, and thinking-phase icon/label. All existing display elements (spinner, tool name, output lines, Esc-to-skip) are preserved.

---

## [0.9.0] — 2026-05-26

### Added

- **`update_goal({updatedObjective})`** — the agent can now sync the goal objective mid-flight when user requirements change, without completing the goal. The `status` parameter is now optional, allowing a pure objective-update call. This ensures the completion auditor evaluates against the latest requirements.
- **`validateGoalUpdate()`** extracted to `goal-policy.ts` — validates that the target goal is active/paused (rejects null or already-complete goals with specific messages). Used by the handler and testable independently.
- **Comprehensive e2e test suite**: 131 tests covering function-level integration (12 tests, 9-scenario matrix + 3 edge-case gates), mock-pi handler tests (4), file-validity/chain checks (6), and real `pi --fork --mode json` fork tests (3 scenarios).
- **Deterministic fork tests**: the `--mode json` fork test uses `--append-system-prompt` + `--tools get_goal,update_goal` to force the AI model to always call the required tools. Validates `tool_execution_start`/`tool_execution_end` JSON events with field-level assertions — no free-text AI output parsing.

### Changed

- **Goal archival deferred until after agent turn completes**: `update_goal` marks the goal complete in-memory and writes an active file (not archived). The `turn_end` lifecycle hook detects completed goals and archives them — after the agent has received the audit/skip result. Previously archival happened inline within the tool handler, before the agent could see the result.
- **`buildCompletionReport` supports `auditSkippedReason`**: skip notifications (disabled auditor, Esc abort) are now included in the tool output text.
- **`accountProgress` guard**: skips `reconcileFocusedGoalFromDisk` for completed goals, preventing lifecycle conflicts.

### Fixed

- **Combined path correct ordering**: when `updatedObjective` + `status: "complete"` are passed together, the objective update is applied first, then the normal completion+audit flow runs against the updated objective.
- **Completion gate timing**: `turnStoppedFor` and `terminate: true` are no longer set for pure objective-sync calls — only for actual completions.

---

## [0.8.2] — 2026-05-26

### Fixed

- **Goal archival deferred until after agent turn completes**: previously, `update_goal` archived the goal file inline within the tool handler before the agent could see the audit result (or skip notification). Now the goal is marked complete in-memory and written as an active file (not archived) during `update_goal`, and archival happens at `turn_end` — after the agent has received the audit/skip result.

### Added

- **`buildCompletionReport` supports `auditSkippedReason`**: skip notifications (disabled auditor, Esc abort) are now included in the tool output text, ensuring the agent sees why the audit was skipped before the goal is archived.
- **Tests**: verify `writeActiveGoalFile` no longer auto-archives for complete status (deferred archival), and `buildCompletionReport` correctly handles `auditSkippedReason` with precedence over `auditorReport`.

---

## [0.8.1] — 2026-05-19

### Changed

- **Audit log messages clarified**: `extensions/goal.ts` — disabled/aborted audit messages now read naturally as goal completion notices ("Goal completed — auditor disabled in settings." / "Goal completed — auditor bypassed (user pressed Escape during audit).").

---

## [0.8.0] — 2026-05-17

### Added

- **C19 iteration-frustration benchmark**: new spec under `specs/` exercising the proposal-refinement cycle with repeated rejection scenarios.
- Spec metadata files: `PRODUCT.md`, `TECH.md`, `MILESTONES.md` for the C19 benchmark.

### Changed

- **Normalized proposal-refinement cycle language**: `extensions/goal-draft.ts`, `extensions/goal-questionnaire.ts`, and `extensions/goal.ts` — consistent terminology across the drafting/refinement pipeline.
- Updated test assertions (`tests/goal-draft.test.ts`) to match the new language.

---

## [0.7.2] — 2026-05-17

### Added

- Gallery image metadata and placeholder screenshot for `pi.dev/packages`.

---

## [0.7.1] — 2026-05-17

### Fixed

- Version metadata in package manifest after 0.7.0 release commit.

---

## [0.7.0] — 2026-05-17

### Added

- **Goal auditor lifecycle** (`feat(auditor)`):
  - `disabled` config flag to turn off auditing entirely.
  - Real-time progress callbacks during audit execution.
  - `audit_skipped` event type recorded in the ledger with reason + auditor metadata.
- **Auditor progress widget**: live spinner, tool tracking, and skip hint in the TUI.
- **Auditor integration**:
  - Escape-key handling during audit (skip with Esc, prevents cascading goal pause).
  - `createSession` factory wiring `AbortSignal` to `session.abort()`.
  - Audit abort detection (both thrown and non-thrown `session.prompt` aborts).
  - Goal completes on audit abort instead of leaving an open state.

### Fixed

- Audit cancellation loop: `confirmBypassAuditor` param respected, skip-once with `triggerTurn` mirroring disabled-bypass path.
- Corrected Esc-to-skip widget message to reflect actual behavior.

### Tests

- Unit tests for disabled config, `audit_skipped` events, and widget skip hint.
- Abort-scenario tests for `runGoalCompletionAuditor`.
- Post-prompt abort detection test.
- Goal policy test validating completion report includes full auditor output.

---

## [0.6.0] — 2026-05-12

### Added

- **Split goal intent and direct set commands**: `/goals-set` / `/sisyphus-set` — create and start a goal immediately from the supplied objective, skipping the discussion flow.

### Changed

- `specs/` directory excluded from npm package.

---

## [0.5.0] — 2026-05-12

### Removed

- Token budget system removed from the drafting runtime.
- **Simplified drafting runtime**: removed token-budget tracking and associated complexity.

---

## [0.4.1] — 2026-05-12

### Added

- **Visible audit dialogue**: the completion auditor now prints its dialogue into the conversation, giving full visibility into the audit reasoning.

---

## [0.4.0] — 2026-05-12

### Changed

- Goal runtime updates — internal refactoring and lifecycle improvements.

---

## [0.3.1] — 2026-05-12

### Added

- **Independent goal completion auditor**: standalone audit step that reviews goal completion before finalizing.

---

## [0.3.0] — 2026-05-12

### Fixed

- **Oracle goal lifecycle audit fixes**: corrected audit lifecycle handling in Oracle-based goal execution.

---

## [0.2.7] — 2026-05-12

### Added

- **Goal abort lifecycle**: proper abort handling for in-progress goals.

---

## [0.2.6] — 2026-05-12

### Changed

- Split goal internals — refactored monolithic goal module into focused sub-modules.

---

## [0.2.5] — 2026-05-12

### Added

- Full `/sisyphus` command now required (no short-form aliases that could cause ambiguity).

---

## [0.2.4] — 2026-05-12

### Changed

- Grouped goal widgets — reorganized widget components for maintainability.

---

## [0.2.3] — 2026-05-12

### Changed

- Simplified Sisyphus goal flow — streamlined the Sisyphus execution loop.

---

## [0.2.2] — 2026-05-12

### Fixed

- Simplified goal widget header — removed redundant status information from the widget display.

---

## [0.2.1] — 2026-05-12

### Added

- **Goal widget component**: initial TUI widget showing goal status in the editor.

---

## [0.2.0] — 2026-05-12

### Added

- **Componentized goal drafting UX**: `/goals` and `/sisyphus` drafting flow extracted into reusable components.

---

## [0.1.2] — 2026-05-11

### Fixed

- Built-in question tools now correctly prefixed to avoid naming collisions.

---

## [0.1.1] — 2026-05-11

### Added

- **Built-in goal questionnaire drafting UI**: interactive questionnaire for goal refinement before confirmation.

---

## [0.1.0] — 2026-05-11

### Added

- Initial release of pi-goal-x (fork of `@capyup/pi-goal`).
- Core goal lifecycle: draft, confirm, execute, pause, resume, complete.
- Two goal styles: regular goals and Sisyphus ordered-execution goals.
- Intent-before-run flow (`/goals`, `/sisyphus`).
- `propose_goal_draft` confirmation gate.
- Auto-continue loop with empty-turn guard.
- Schema-gated lifecycle transitions.
- Multiple open goals with session-local focus.
- Goal status overlay widget.
- MIT license.

<!-- Version links for navigation -->

[0.18.4]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.18.4
[0.18.3]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.18.3
[0.16.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.16.0
[0.15.1]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.15.1
[0.15.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.15.0
[0.14.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.14.0
[0.13.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.13.0
[0.12.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.12.0
[0.11.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.11.0
[0.10.2]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.10.2
[0.10.1]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.10.1
[0.10.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.10.0
[0.9.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.9.0
[0.8.1]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.8.1
[0.8.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.8.0
[0.7.2]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.7.2
[0.7.1]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.7.1
[0.7.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.7.0
[0.6.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.6.0
[0.5.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.5.0
[0.4.1]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.4.1
[0.4.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.4.0
[0.3.1]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.3.1
[0.3.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.3.0
[0.2.7]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.2.7
[0.2.6]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.2.6
[0.2.5]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.2.5
[0.2.4]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.2.4
[0.2.3]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.2.3
[0.2.2]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.2.2
[0.2.1]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.2.1
[0.2.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.2.0
[0.1.2]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.1.2
[0.1.1]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.1.1
[0.1.0]: https://github.com/tmonk/pi-goal-x/releases/tag/v0.1.0
