# Technical plan

Checked against `main` at 0.37.1 (a2941e2). File names and line facts below are from that commit.

## The two limits that shape everything

**Engine size.** `tests/goal-runtime-speed.test.ts` bounds the source that loads with `goal-engine.ts`: under 540,000 bytes and at most 75 files. On `main` it is **539,792 bytes in 74 files**: 208 bytes and one file of room. So:

- All behaviour goes in files that load on first use (`await import(...)`), only when the setting that needs them is set. Those files do not count.
- Only settings parsing and resolution, and a few call sites, have to grow engine-loaded files (`settings/schema.ts`, `settings/resolve.ts`, `goal-user-module.ts`, `goal-scheduler.ts`, `goal-scheduler-rules.ts`, `goal-events.ts`). Put the new parsers in **one** new engine-loaded file, `settings/extras.ts` (the 75th file), and keep the edits to the others to call sites.
- Budget: at most **+8,000 bytes** of engine-loaded source for all ten ideas. Raise the bound once, from 540,000 to 548,000, with a comment naming this spec, as the customising work did (530,000 → 540,000). Measure with the test and write the real number in `MILESTONES.md` and the PR. If it comes in under, set the bound to the measured size rounded up to the next 1,000.
- The startup bound (`goal-shell.ts`, under 50,000, now 47,806) must not move. Nothing here touches the shell.

**Prompt cache.** Nothing may change the system prompt, the policy block or the tool definitions (`goal-tool-defs.ts`). Text for the agent goes only into tool results (`update_goal_task`, the completion tool) and the draft user message. Text for the auditor goes into its `warmContext`, which is its own request. `tests/goal-cache-rules.test.ts` must pass unchanged; add a case that runs a goal with every new setting on (hooks, verify, profile, quiet hours, sinks) and checks the request shapes match the plain run.

## Settings (`settings/extras.ts`, `schema.ts`, `resolve.ts`)

New keys on `GoalSettingsLayer`, parsed in `settings/extras.ts` and called from the `switch` in `parseSettingsLayer` (`schema.ts`, about line 380-600):

| Key | Type | Scope | Notes |
| --- | --- | --- | --- |
| `module` | string \| string[] (1-8) | global | widen today's string |
| `hooks` | `Record<eventType, string>` | global | keys checked against the ledger event list in `goal-ledger-validate.ts` (import the key list, not the validator) |
| `verify` | string[] (1-10, each 1-500 chars, no newlines) | both | project needs trust |
| `profiles` | `Record<name, layer>` (1-20 names, `[a-z0-9-]{1,32}`) | both | each entry parsed with `parseSettingsLayer(entry, scope)` and then checked against the allowlist below |
| `profile` | string | both | names a profile; unknown name is a warning and no profile applies |
| `schedule.quietHours` | `"HH:MM-HH:MM"` | both | may cross midnight; equal ends is an error |
| `schedule.pauseAtBudgetPercent` | integer 1-99 | both | |
| `sinks.jsonl` / `sinks.markdown` | path | global | `~/` and relative-to-agent-dir like `module` (`userModuleFile`) |
| `sinks.webhook` | `http:` or `https:` URL | global | |

Project-scope values for the global-only keys are refused with the same diagnostic shape as `module` today.

Profile allowlist (keys a profile may set): `provider`, `model`, `thinkingLevel`, `disabled`, `auditorTimeoutMinutes`, `auditorMaxToolCalls`, `auditorProjectResources`, `oracle`, `maxIdleTurns`, `maxGoalMinutes`, `maxAutonomousRuns`, `stallTimeoutMinutes`, `schedule`, `instructions`, `verify`, `dashboard`, `draftStyle`, `idleContinuationBackoff`, `strictExecutionContract`, `objectiveMaxChars`. Anything else in a profile is an `unknown_key` diagnostic at `profiles.<name>.<key>`. A profile inside a profile is refused.

Resolution (`resolvedSettingsSnapshot` in `resolve.ts`):

- Active profile name: project `profile` > global `profile`.
- Profile body: the project's `profiles[name]` if it exists, else the global one. (No merging of two same-named profiles; it keeps the rule easy to state.)
- Order becomes **environment > profile > project > global > default**. Add the profile as a third sparse layer: `resolveLeaf` (in `goal-startup.ts`) gets a `profileValue` checked after the environment, and the `resolve` helper in `resolve.ts` passes `get(profileLayer)`. The source is `"profile"`, so provenance and `/goal-status` show it for free. `ResolvedSetting.source` gains `"profile"`; check every `switch` on it (`goal-settings-menu.ts` `sourceLabel`, `goal-status.ts`).
- `verify` resolves as a whole list from one layer (the highest that sets it), not merged, and keeps its source so trust can be checked against the file it came from.
- The cache key for the resolved snapshot already covers both layers, so a profile switch (a file write) is picked up.

`docs/settings.schema.json`: add every key; `profiles.*` reuses the top-level definitions via `$ref`. The existing test that checks the schema covers every parser key must pass.

## Module loading (`goal-user-module.ts`)

- `module` may be a list. Keep `entries` keyed by file (it already is). Add `getUserModules(setting): GoalUserModule[]` returning the loaded ones in order, and make `getUserModule` the first of them so the dashboard path barely changes. `userModuleStatus` reports each file.
- Widen `GoalUserModule` with the three hook signatures (types only, no engine bytes after compile, but they count as source: keep them short).
- `sendEventToUserModule` sends to every module, and passes a second argument `{ goal }`. Build `goal` lazily with the RPC snapshot builder (`buildGoalRpcSnapshot` in `goal-rpc.ts`, export it) and only when some module's `onEvent` takes two arguments (`fn.length >= 2`), so the common case costs nothing.

## Hook runner (new lazy file `goal-hooks.ts`)

One small runner used by all three decision hooks:

```ts
runDecisionHooks(modules, name, args, { timeoutMs: 30_000, signal }): Promise<{ block?: string; approve?: string; notes: string[]; problems: string[] }>
```

- Calls `mod[name]` in order with `structuredClone` of the arguments. Awaits each with a 30 s timeout (`Promise.race` with a timer that is `unref`'d, and the abort signal).
- Reads only `block`, `approve` (only for `beforeComplete`) and `note`, each a string, trimmed, cut to 2,000 characters, and with `RESERVED_INSTRUCTION_TEXT` matches removed (export the regex from `schema.ts`). A non-object return is "carry on".
- First `block` stops the loop. `approve` is kept and only counts if no later module blocks.
- A throw or timeout is reported with `reportUserModuleError(name, error)` and the hook is skipped.

### Completion (`goal-completion.ts`, already lazy)

The order inside `runGoalCompletionFlow` becomes:

1. Flush, gate, task-list warning (as now).
2. The goal's own verify command (as now, lines ~114-130).
3. **Settings `verify` list** (new): only if `!settings.disableContracts`. For project-sourced lists, check trust first (below). Run each with `runVerifyCommand` in order; stop at the first failure and return the same "Goal completion rejected: the verify command `x` exited with code N" result. Collect `{ command, ok, exitCode, timedOut, output }` for every one that ran, and add a "passed" line per command to `verifyNote`.
4. **`beforeComplete`** (new): only if a module is set. Pass `(goal, { cwd, verify: results, signal })`, where `goal` is the RPC snapshot model. `block` → return "Goal completion rejected by your module: <reason>" with no audit events (same as a failed verify). `approve` → append `audit_started` with `provider: "module"` and `model: <file name>`, then `audit_result` with `verdict: "approved"` and the reason as report, post the audit message, and `commitCompletion` with that report. Notes are added to `warmContext` under "Notes from your module:".
5. Skip check (`target.skipAuditor` / `config.disabled`), then the model auditor (as now).
6. **`onAuditResult`** (new): after `auditor` returns and before `settle(...)` on line ~220. Pass `({ verdict, report, model }, { goal, cwd })`. If the verdict is `approved` and a module blocks, change it to `disapproved` and append "Rejected by your module: <reason>" to the report. Notes are appended to the report text the agent sees. A rejection or error is never turned into an approval.
7. Settle and commit (as now). `commitCompletion`'s revision check still protects against changes during the hooks, because the hooks only get copies.

The Escape bypass path (`userBypass`) runs none of the hooks after step 4: the user's choice wins.

Use existing ledger event shapes only (`audit_started`, `audit_result`). Do not add new event types or enum values: older versions read the same ledger and the validator in `goal-ledger-validate.ts` would reject them.

### Task start (`goal-task-tools.ts`, already lazy)

In `update_goal_task`, before `updateOne(...)` for `status === "start"` (about line 197) and for each `start` in the batch path (about line 172, before `core.goalService.updateTasks`): if a module is set, run `beforeTaskStart(task, { goal, cwd })` with the task node from the snapshot model's `taskTree`. A `block` returns "Task <id> was not started: <reason>" and nothing is written; in a batch, the whole batch is refused with that message, as a failed validation is today. Notes are appended to the "Started t3…" text. The host RPC never starts tasks, so it needs no change.

## Verify trust (`goal-verify-command.ts`, lazy)

- Reuse the trust file and `trustKey(cwd, command)`. Add `isVerifyListTrusted(cwd, list)` (every command trusted) and `trustVerifyList(cwd, list)`.
- Where `trustVerifyCommand(ctx.cwd, contract)` is called today (`goal-drafting-tools.ts` lines ~130 and ~181, `goal-commands.ts` ~247), also trust the current project-sourced `verify` list, and tell the user once: "Trusted the verify commands in .pi/pi-goal-x-settings.json: npm test, npm run lint".
- `/goal-settings` gets a `verify` row (read-only list) with a "Trust these commands for this project" action when the list is project-sourced and untrusted.
- Global-sourced lists are always trusted. A profile's list is trusted by the scope of the file the profile came from.

## Shell hooks and sinks (new lazy file `goal-outbound.ts`)

In `goal-events.ts` `startSession`, the ledger listener already loads settings for `module` on each batch. Extend it: if `hooks` or `sinks` is set, `void import("./goal-outbound.ts").then(m => m.deliver(settings, ctx.cwd, events))`. Three lines in an engine file; the rest is lazy.

`deliver`:

- **hooks**: for each event with a matching key, `spawn(command, { cwd, shell: true, stdio: ["pipe", "ignore", "pipe"], detached on posix, env: {...process.env, PI_GOAL_EVENT, PI_GOAL_ID, PI_GOAL_PROJECT} })`, write the event JSON to stdin, kill the process group after 30 s (same kill code as `runVerifyCommand`; move it into a shared helper). A module-level counter keeps at most 4 running; extra events are dropped and counted. Non-zero exit or a spawn error is reported via the same `reportUserModuleError`-style status line, under `hooks`.
- **jsonl**: `fs.appendFile` of one line per event, `{ v: 1, project: cwd, event }`, creating the folder. Errors go to status.
- **webhook**: `fetch(url, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ v: 1, project: cwd, events }), signal: AbortSignal.timeout(5000) })`, not awaited, errors to status.
- **markdown**: on `goal_completed` or `goal_aborted`, load the goal by id (archived path is on the event), render with the existing completion report builder (`buildCompletionReport` / `buildTaskSummary` in `goal-policy.ts`) plus objective and usage, write `<YYYY-MM-DD>-<goalId>.md` atomically.

Nothing here blocks the session, and nothing is awaited by the ledger write.

## Scheduler rules (`goal-scheduler-rules.ts`, `goal-scheduler.ts`)

- Pure function in `goal-scheduler-rules.ts`: `quietDelay(rule: string | undefined, now: Date): number` returns milliseconds until the quiet window ends, or 0. Local time. Handles windows that cross midnight. Unit tests with fixed dates (and a DST-change day).
- In `schedule()` (about line 400), after the allowance check and before `holdForWait`: if `quietDelay > 0`, clear the continuation timer and accounting and `this.later(ctx, delay, () => this.schedule(ctx))`, the same way idle pacing holds. The goal is not written, so the policy block does not change.
- In `authorizeDispatch` (about line 445), return `"deferred"` when `quietDelay > 0`, as it already does for idle pacing, so an armed continuation that lands inside the window waits.
- Dashboard: the scheduling row shows "quiet until HH:MM" (through `t()`) while held. Add the field to the dashboard model next to the existing scheduling text.
- `pauseAtBudgetPercent`: in `schedule()`, next to `budgetReached(g)`: if `g.tokenBudget` and `tokensUsed >= tokenBudget * pct / 100`, `this.pause(ctx, "Goal reached {pct}% of its token budget (pauseAtBudgetPercent). Raise the budget or the setting, then use /goal-resume.")`. Same pause path as the time limit, so the policy block changes exactly as it does for any pause.

## Profiles in /goal-settings (`goal-settings-menu.ts`, `goal-commands.ts`, lazy)

- Menu: a "profile" row, kind `choice`, choices = `["(none)", ...profile names]`, written with the existing `mutateSettingsLayer` to the chosen scope (`profile` key; "(none)" unsets it).
- `/goal-settings profile <name>`: in `goal-commands.ts` next to the `controls` branch (about line 541). Writes `profile` to the file that defines the profile (project if the project has it, else global). Unknown name: notify the list of names.
- Do not change the command's description strings.
- After a switch, run the same refresh as after any settings edit, then notify "Profile: strict".

## Templates (`goal-draft-start.ts`, lazy; new lazy file `goal-templates.ts`)

- `listTemplates(cwd)`: read `*.md` in `<project>/.pi/goal-templates/` and `<agentDir>/goal-templates/`, project wins by name. Names `[a-z0-9-]{1,32}`. Parse an optional front matter block for `description` only. Cap each body at 8,000 characters.
- In the `/goal` and `/sisyphus` handlers, before `startGoalDrafting`: if the topic starts with `#name ` (or is exactly `#name`) and that template exists, strip it and pass the template. If the topic is empty, `ctx.hasUI`, and templates exist, show `ctx.ui.select` with "No template" first.
- `startGoalDrafting` takes an optional template and adds `\n\nUse this template:\n<body>` to the draft message, before the `instructions.draft` block. Nothing else changes.

## Status and docs

- `/goal-status` (`goal-status.ts`, lazy): lines for active profile, each module and its state, hooks (and dropped count), verify list with source and trust, schedule, sinks and their last problem.
- `docs/customising.md`: a section per idea, each with one JSON or JS example, and the table at the top extended. Keep it short.
- `docs/examples/` as in PRODUCT.md, plus `README.md`. `package.json` `files` already includes `docs/examples`.

## Tests

New test files need `node scripts/run-unit-tests.mjs --write-manifest`. Use `tests/support/extension-harness.ts` for anything that needs a session.

- `tests/goal-extensibility-settings.test.ts`: parsing and diagnostics for every new key; global-only refusal in project files; profile allowlist; profile resolution order and provenance; `profile` unknown name; schema covers the keys.
- `tests/goal-hooks.test.ts`: runner order, first block wins, approve only without block, timeout, throw, note cleaning and cap, cloned arguments.
- `tests/goal-completion-hooks.test.ts`: verify list pass/fail/untrusted, beforeComplete block/approve/note, onAuditResult can only tighten, Escape bypass skips hooks, ledger shows only existing event types.
- `tests/goal-task-start-hook.test.ts`: single and batch start, block and note.
- `tests/goal-scheduler-rules.test.ts` (extend): `quietDelay` across midnight and DST; `tests/goal-scheduler.test.ts` (extend): held not paused, deferred dispatch, budget-percent pause.
- `tests/goal-outbound.test.ts`: shell hook gets stdin and env, the 4-process cap, timeout kill; jsonl line shape; webhook against a local HTTP server; markdown file on completion.
- `tests/goal-templates.test.ts`: discovery, project over global, `#name` only when it exists, `#123` untouched, draft message contains the body.
- `tests/goal-examples.test.ts`: import every `docs/examples/*.mjs` and call each export with a fake model; no network (stub `fetch`).
- `tests/goal-cache-rules.test.ts`: the extra all-settings case described above.
- `tests/goal-runtime-speed.test.ts`: the bound change and its comment, nothing else.

Run the full suite and `npm run check` before the PR. The bench gate (`bench:naf`) must pass; if an export used by `experiments/bench/*.mjs` moves, keep it exported.

## Order of work

Each step is its own commit and leaves `main`-quality code; together they go in one PR unless it gets too big to review, in which case split after step 4.

1. Settings: `settings/extras.ts`, schema, resolution with the profile layer, schema JSON, status lines. Measure engine bytes.
2. Module list and the hook runner.
3. Completion: verify list and trust, `beforeComplete` (with `approve`), `onAuditResult`.
4. Task start hook.
5. Profiles in `/goal-settings`.
6. Scheduler rules.
7. Shell hooks and sinks.
8. Templates.
9. Examples gallery and docs.
10. Final measurement, bound comment, CHANGELOG entry under Unreleased.
