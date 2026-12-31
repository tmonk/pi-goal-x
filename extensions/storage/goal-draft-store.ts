// A copy of an unfinished draft, kept in the project so another session, pi or Pi Roam, can continue it.
import * as fs from "node:fs";
import * as path from "node:path";
import type { ActiveGoalDraft, GoalDraftMode } from "../goal-drafting.ts";
import { writeFileAtomicSync } from "./atomic-rename.ts";
import { ensureGoalStorageDirectory, goalStoragePath, type GoalStorageContext } from "./goal-root.ts";

const DRAFTS_DIR = ".pi/goals/drafts";
const draftPath = (startedAt: string): string => `${DRAFTS_DIR}/draft-${startedAt.replace(/\D/g, "")}.json`;

/** Best effort: the copy never gets in the way of drafting. */
export function keepDraft(ctx: GoalStorageContext, draft: ActiveGoalDraft): void {
	if (!draft.originalTopic) return;
	try {
		ensureGoalStorageDirectory(ctx, DRAFTS_DIR);
		const { questionnaireEcho: _, ...kept } = draft;
		writeFileAtomicSync(goalStoragePath(ctx, draftPath(draft.startedAt)), JSON.stringify(kept));
	} catch {}
}

export const isDraftKept = (ctx: GoalStorageContext, draft: ActiveGoalDraft): boolean => fs.existsSync(goalStoragePath(ctx, draftPath(draft.startedAt)));

/** For a dialog about the draft: aborts it once the draft is finished elsewhere. `stop` when the dialog closes. */
export function watchDraft(ctx: GoalStorageContext, draft: ActiveGoalDraft): { close: AbortSignal; stop(): void } {
	const closer = new AbortController();
	if (!isDraftKept(ctx, draft)) return { close: closer.signal, stop: () => {} };
	const file = goalStoragePath(ctx, draftPath(draft.startedAt));
	const look = () => {
		if (!fs.existsSync(file)) closer.abort();
	};
	fs.watchFile(file, { interval: 500, persistent: false }, look);
	return { close: closer.signal, stop: () => fs.unwatchFile(file, look) };
}

/** The newest draft of this kind kept in the project. */
export function savedDraft(ctx: GoalStorageContext, mode: GoalDraftMode, targetGoalId?: string): ActiveGoalDraft | undefined {
	try {
		const dir = goalStoragePath(ctx, DRAFTS_DIR);
		for (const name of fs.readdirSync(dir).filter((file) => file.endsWith(".json")).sort().reverse()) {
			try {
				const saved = JSON.parse(fs.readFileSync(path.join(dir, name), "utf8")) as ActiveGoalDraft;
				if (typeof saved.originalTopic === "string" && typeof saved.startedAt === "string" && saved.mode === mode && saved.targetGoalId === targetGoalId) return saved;
			} catch {}
		}
	} catch {}
	return undefined;
}
