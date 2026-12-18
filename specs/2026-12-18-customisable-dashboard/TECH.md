# Technical plan

## Settings

- `settings/schema.ts`: `GoalDashboardSettings` (sparse layer type = resolved type, every field optional) and a `parseDashboardLayer` that reports unknown keys and bad values per leaf. `module` in a project file is rejected with a diagnostic.
- `settings/resolve.ts`: each leaf resolves project > global > default with provenance (`dashboard.mode`, `dashboard.rows.file`, ...). `value.dashboard` is only set when something is configured, so the default path stays as it is.

## Rendering (`widgets/`)

- `dashboard-box.ts`: `Box` takes `borders` (default true). Without borders the header, rules and footer are plain muted text and rows have no side edges.
- `goal-dashboard-renderer.ts`: compact sections become `[rowKey, section]` pairs; a disabled row key skips its section. `maxTaskRows` replaces the width-based task budget; `hideCompleted` filters the compact list (current task always stays). New `renderLineDashboard`.
- `goal-user-module.ts`: loads the module once per path and mtime with `import(pathToFileURL(...)?v=mtime)`, caches the function, and asks the widget to repaint when the load finishes. A throw or a bad return value falls back to the built-in dashboard and reports once.
- `goal-widget.ts`: passes `settings.dashboard` into the render options, calls the custom renderer for the focused-goal dashboard (compact and expanded). Audit and unfocused panels stay built-in. The height bound still applies to custom output.

## Events

`goal-ledger-sink.ts` keeps a listener list, called for every event batch before the ledger write. `goal-events.ts` subscribes at session start, emits `pi-goal:event:v1` and calls the module's `onEvent`.

## Texts and instructions

`i18n/index.ts` checks a `texts` map before the catalog. `instructions.goal` is added to the goal state block (outside the cached fragment), `auditor` to the auditor prompt, `draft` to the draft prompt.

## Module contract

```js
// ~/.pi/agent/goal-dashboard.mjs
export default function render(model, { width, theme, expanded, fit }) {
  return [`goal ${model.status.code} ${model.taskProgress?.completed ?? 0}/${model.taskProgress?.total ?? 0}`];
}
```

`model` is the same `GoalDashboardModel` as the host RPC `snapshot`. Returning `undefined` means "use the built-in dashboard", so a renderer can handle only expanded mode, for example.

## Docs and checks

- `docs/customising.md`, `docs/settings.schema.json`, `docs/examples/goal-line.mjs`; the doc is added to `package.json` files.
- Tests: parse and diagnostics, resolution and provenance, borderless/rows/maxTaskRows/hideCompleted/line output at several widths (width-safe), renderer load, fallback on throw, project-scope renderer rejected, schema covers every parser key.
