# pi-goal-x on Pi Roam

Pi Roam cannot load pi extensions, so pi-goal-x is also a Pi Roam plugin. The plugin and the extension share the goal rules, the prompts, the tool definitions and the auditor. Pi Roam is in alpha, so its plugin API may change. This was built and tested against `@earendil-works/pi-roam` 1.11.0.

## Install

```sh
pi-roam plugin install npm:pi-goal-x
```

This works from the first release after 0.39.5.

## Use

Ask the agent to set a goal, for example "Set a goal: make the tests pass". It keeps working until the auditor approves the result. To pause, resume or clear the goal, ask for that in words.

Pressing Stop holds the goal until you ask to resume it. The goal also waits for you after three turns in a row without a tool call, or when its token budget is spent. It survives a restart.

## What the plugin does not have yet

- No goal panel, dashboard or `/goal` commands.
- No drafting questions or confirmation before a goal is created.
- No waiting on something and continuing later.
- No settings file, hooks or verify commands.

## How it is laid out

| Path | What is in it |
|---|---|
| `plugin.json` | The plugin's manifest |
| `src/` | What only Pi Roam needs: tools, the goal's storage, continuing and the auditor |
| `extensions/` | The extension, including the parts both use |
| `tests/roam/` | Tests on a real Pi Roam server with a scripted model |

Pi Roam builds the plugin from these files. A file it reaches may not import pi's packages (types are fine) or use a dynamic `import()`, and any other package it uses must be in `dependencies`.

Run the tests with `npm run test:roam`. They need Node 26.15.1 or newer.
