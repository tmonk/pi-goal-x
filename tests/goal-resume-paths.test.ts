/**
 * Every way to say "go on" must send the next turn, even when something from
 * an earlier session is still open. #219: a tweak draft restored with the
 * session held every continuation back while the goal showed as running.
 */

import { mkdirSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import assert from "node:assert/strict";
import { createExtensionHarness } from "./support/extension-harness.ts";
import { hasActiveDraft } from "../extensions/goal-drafting.ts";
import { removeDir, tempDir } from "./support/fs.ts";

type Entry = { type: "custom"; customType: string; data: unknown };

/** A paused goal with, optionally, a tweak draft left open. Returns the session entries to restore from. */
async function previousSession(cwd: string, withDraft: boolean): Promise<Entry[]> {
	const old = createExtensionHarness({ cwd, hasUI: true, sessionId: "old", custom: "dialog" });
	await old.sessionStart();
	await old.runCommand("goal-direct", "Ship the report");
	await old.runCommand("goal-pause");
	if (withDraft) await old.runCommand("goal-tweak", "Narrow the scope");
	assert.equal(hasActiveDraft(old.core), withDraft);
	return old.entries;
}

/** The same project in a new session, restored from the old session's entries. */
async function restoredSession(cwd: string, entries: Entry[], confirmResume: boolean) {
	const h = createExtensionHarness({ cwd, hasUI: true, mode: "tui", sessionId: "new", sessionEntries: () => entries, ui: { confirm: async () => confirmResume } });
	await h.sessionStart("resume");
	return h;
}

for (const withDraft of [false, true]) {
	const label = withDraft ? "with a tweak draft still open" : "with no draft";

	test(`/goal-resume sends the next turn, ${label}`, async () => {
		const cwd = tempDir("goal-resume-paths-");
		mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
		try {
			const h = await restoredSession(cwd, await previousSession(cwd, withDraft), false);
			assert.equal(h.core.state.goal?.status, "paused", "declining the prompt keeps it paused");
			assert.equal(hasActiveDraft(h.core), withDraft, "the draft came back with the session");
			await h.runCommand("goal-resume");
			assert.equal(h.core.state.goal?.status, "active");
			assert.equal(hasActiveDraft(h.core), false);
			assert.equal(h.core.runtime.continuationPendingFor(h.core.state.goal!.id), true);
		} finally {
			removeDir(cwd);
		}
	});

	test(`confirming "Resume paused goal?" sends the next turn, ${label}`, async () => {
		const cwd = tempDir("goal-resume-paths-");
		mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
		try {
			const h = await restoredSession(cwd, await previousSession(cwd, withDraft), true);
			assert.equal(h.core.state.goal?.status, "active");
			assert.equal(hasActiveDraft(h.core), false);
			assert.equal(h.core.runtime.continuationPendingFor(h.core.state.goal!.id), true);
		} finally {
			removeDir(cwd);
		}
	});
}

test(`declining "Resume paused goal?" leaves the goal paused and the draft open`, async () => {
	const cwd = tempDir("goal-resume-paths-");
	mkdirSync(path.join(cwd, ".pi", "goals", "archived"), { recursive: true });
	try {
		const h = await restoredSession(cwd, await previousSession(cwd, true), false);
		assert.equal(h.core.state.goal?.status, "paused");
		assert.equal(hasActiveDraft(h.core), true, "nothing was resumed, so the draft stays");
		assert.equal(h.core.runtime.continuationPendingFor(h.core.state.goal!.id), false);
	} finally {
		removeDir(cwd);
	}
});
