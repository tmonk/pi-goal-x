import { unlinkSync } from "node:fs";
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import { goalStoragePath } from "./storage/goal-root.ts";
import type { GoalDraftingFocus } from "./prompts/goal-draft-prompts.ts";
import { nowIso } from "./goal-record.ts";
import type { GoalDiskSync, GoalFocusedGoalAccess, HostSlice } from "./goal-core-types.ts";
import { t } from "./i18n/index.ts";

export type GoalDraftMode = GoalDraftingFocus | "tweak";

export const DRAFT_ENTRY = "pi-goal-draft";
const DRAFT_ENTRY_VERSION = 1;

/**
 * Branch-local durable draft session, persisted through custom session entries
 * so an unconfirmed draft survives compaction and tree navigation. A copy is
 * kept in the project (storage/goal-draft-store.ts). It is never a goal file or ledger event.
 */
interface GoalDraftSession {
	version: 1;
	mode: GoalDraftMode;
	seed: string;
	targetGoalId?: string;
	startedAt: string;
	auditorEnabled: boolean;
	/** Tombstone marker: set when the draft is cancelled, confirmed, or replaced. */
	clearedAt?: string;
}

export interface ActiveGoalDraft {
	mode: GoalDraftMode;
	originalTopic: string;
	targetGoalId?: string;
	startedAt: string;
	auditorEnabled: boolean;
	/** E5: formatted questionnaire Q&A to echo in the created-goal report. */
	questionnaireEcho?: string;
}

/** What a draft needs to record itself in the session. */
export type DraftRecorder = HostSlice<"appendEntry">;


// One draft per core; the core is only the key here.
const activeDrafts = new WeakMap<object, ActiveGoalDraft>();

export function activeDraft(core: object): ActiveGoalDraft | undefined { return activeDrafts.get(core); }

export function hasActiveDraft(core: object): boolean { return activeDraft(core) !== undefined; }

function draftSessionEntry(core: DraftRecorder, session: GoalDraftSession): void {
	try {
		core.pi.appendEntry(DRAFT_ENTRY, session);
	} catch {}
}

function sessionOf(draft: ActiveGoalDraft, clearedAt?: string): GoalDraftSession {
	return {
		version: 1,
		mode: draft.mode,
		seed: draft.originalTopic,
		targetGoalId: draft.targetGoalId,
		startedAt: draft.startedAt,
		auditorEnabled: draft.auditorEnabled,
		...(clearedAt ? { clearedAt } : {}),
	};
}

/** Make `draft` the active draft in memory and in the durable session entry. */
export function setActiveDraft(core: DraftRecorder & object, draft: ActiveGoalDraft): void {
	activeDrafts.set(core, draft);
	draftSessionEntry(core, sessionOf(draft));
}

export function clearGoalDrafting(core: DraftRecorder & object, ctx: ExtensionContext): void {
	const existing = activeDrafts.get(core);
	if (!existing) return;
	activeDrafts.delete(core);
	// Tombstone the durable entry: the last entry wins on rehydration.
	draftSessionEntry(core, sessionOf(existing, nowIso()));
	// The project copy goes too.
	try { unlinkSync(goalStoragePath(ctx, `.pi/goals/drafts/draft-${existing.startedAt.replace(/\D/g, "")}.json`)); } catch {}
}

/**
 * Rehydrate a durable draft on session_start / session_tree. Restores only a
 * valid, un-cleared draft whose tweak target still matches the focused goal;
 * stale tweak drafts are tombstoned.
 */
export function rehydrateDraft(core: DraftRecorder & GoalDiskSync & GoalFocusedGoalAccess, ctx: ExtensionContext): void {
	const live = activeDraft(core);
	activeDrafts.delete(core);
	let session: GoalDraftSession | null = null;
	try {
		const entries = ctx.sessionManager.getBranch();
		for (let i = entries.length - 1; i >= 0; i--) {
			const entry = entries[i] as { type?: string; customType?: string; data?: unknown };
			if (entry.type === "custom" && entry.customType === DRAFT_ENTRY) {
				session = entry.data as GoalDraftSession;
				break;
			}
		}
	} catch {
		session = null;
	}
	if (!session || session.version !== DRAFT_ENTRY_VERSION || session.clearedAt) return;
	if (session.mode === "tweak") {
		core.reconcileFocusedGoalFromDisk(ctx);
		if (!core.state.goal || core.state.goal.id !== session.targetGoalId) {
			// The tweak target is gone or no longer focused — the draft is stale.
			draftSessionEntry(core, { ...session, clearedAt: nowIso() });
			ctx.ui.notify(t("The goal tweak draft is stale (its target goal changed); it was discarded."), "warning");
			return;
		}
	}
	const sameDraft = live?.startedAt === session.startedAt && live.originalTopic === session.seed && live.mode === session.mode && live.targetGoalId === session.targetGoalId;
	activeDrafts.set(core, {
		mode: session.mode,
		originalTopic: session.seed,
		targetGoalId: session.targetGoalId,
		startedAt: session.startedAt,
		auditorEnabled: session.auditorEnabled,
		...(sameDraft ? { questionnaireEcho: live.questionnaireEcho } : {}),
	});
}
