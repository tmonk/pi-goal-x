# Driving pi-goal-x from a script or another agent

The user here is an outside agent that operates Pi: `-p`, JSON, RPC or a terminal.

- `pi -p` and JSON runs keep going until the goal stops, then say how it ended and exit 0 (complete), 3 (blocked), 4 (paused), 5 (budget) or 6 (still open).
- Goal commands show their messages in `-p` and JSON. A refused `/goal-clear` exits 1.
- RPC and JSON get a `pi-goal-state` session entry (`status`, `next`, `reason`). `next: "none"` means the run is over.
- In the terminal, `/goal-clear` starts on "Keep goal".
- `docs/agents.md` explains all of it.

Nothing changes in prompts or tool schemas, so the prompt cache is unaffected. No new command, tool or setting.
