import type { Theme } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { wrapTaskLine } from "../goal-task-confirmation.ts";

/** Where the context renderer sends its lines; the dialog renderer supplies one that wraps and truncates for its width. */
interface ContextOutput {
	/** One line, truncated to the dialog width. */
	line(text: string): void;
	/** A line wrapped to the dialog width. */
	wrapped(text: string): void;
	/** A "│"-prefixed line whose wrapped continuations keep the box edge. */
	wrappedPipe(text: string): void;
	blank(): void;
}

/** Render a question's context block with per-line styling. No truncation. */
export function renderContextLines(context: string, out: ContextOutput, theme: Theme, safeWidth: number): void {
	// A task row: coloured checkbox, continuations under the title, contract dimmed on its own row.
	const task = (frame: string, line: string) => {
		const { lead, rows } = wrapTaskLine(line, safeWidth - visibleWidth(frame));
		const color = lead.includes("[x]") ? "success" : "warning";
		rows.forEach((row, i) => {
			const start = i === 0 ? lead.replace(/\[.\]/, (box) => theme.fg(color, box)) : row.indent;
			out.line(frame + start + theme.fg(row.contract ? "dim" : "muted", row.text));
		});
	};
	const rawLines = context.split("\n");
	for (const rawLine of rawLines) {
		const trimmed = rawLine.trim();
		// Empty line — preserve as spacing
		if (!trimmed) {
			out.blank();
			continue;
		}

		// 1. Announcement header — "● Goal draft/tweak ready for confirmation."
		if (/^● Goal (draft|tweak) ready for confirmation\.$/.test(trimmed)) {
			out.wrapped(theme.fg("accent", rawLine));
			continue;
		}

		// 2. Section marker — "─── Name ───" → full-width box-drawing header
		const sectionMatch = trimmed.match(/^───\s+(.+?)\s+───$/);
		if (sectionMatch) {
			const sectionName = sectionMatch[1];
			const namePart = ` ${sectionName} `;
			const left = "┌─";
			const right = "──";
			const fill = Math.max(0, safeWidth - 2 - visibleWidth(left + namePart + right));
			out.line(theme.fg("accent", left + namePart + "─".repeat(fill) + right));
			continue;
		}

		// 3. Lines with │ prefix come from buildDraftConfirmationText / buildTweakConfirmationText.
		if (trimmed.startsWith("│")) {
			const afterPipe = trimmed.slice(1).trim();
			// 3a. Task checkbox under │ prefix — detect before key-value to avoid
			// "[x] t1: ..." being misinterpreted as a key-value pair.
			const pipeTaskMatch = afterPipe.match(/^(\[.\])(\s+)(.+)$/);
			if (pipeTaskMatch) {
				// Preserve inner whitespace between │ and the task marker (e.g. "   " in "│   [x]...")
				task("│", trimmed.slice(1));
				continue;
			}
			// 3b. Key-value content (e.g. "│   Mode: Normal goal", "│   Auto-continue: yes")
			if (afterPipe.includes(": ")) {
				const colonIdx = afterPipe.indexOf(": ");
				const val = afterPipe.slice(colonIdx + 2).trim();
				const keyPart = rawLine.slice(0, rawLine.indexOf(afterPipe) + colonIdx + 2);
				if (val === "yes" || val === "no") {
					out.wrappedPipe(theme.fg("muted", keyPart) + theme.fg(val === "yes" ? "success" : "warning", val));
					continue;
				}
				out.wrappedPipe(theme.fg("muted", rawLine));
				continue;
			}
			// 3c. Generic content under │ prefix (topic, goal text, etc.)
			out.wrappedPipe(theme.fg("muted", rawLine));
			continue;
		}

		// 4. Goal objective structure lines — detected before task checkboxes
		// because === Goal could overlap with ─── markers but we already checked those.
		const GOAL_SECTION_RE = /^(=== (Goal|Sisyphus Goal) ===|Objective:|Success criteria:|Boundaries:|Constraints:|Verification contract:|If blocked:)/;
		if (GOAL_SECTION_RE.test(trimmed)) {
			out.wrapped(theme.fg("accent", rawLine));
			continue;
		}

		// 5. Actual box-drawing borders (┌ └ ├ └ ┐ ┤ ┘ ─) — NOT │ which is handled above
		if (/^[┌├└┐┤┘─]/.test(trimmed)) {
			out.wrapped(theme.fg("dim", rawLine));
			continue;
		}

		// 6. Task checkbox item — "[ ] ...", "[x] ...", or "[~] ..." (with optional indent)
		const checkMatch = trimmed.match(/^(\[.\])(\s+)(.+)$/);
		if (checkMatch) {
			task("", rawLine.trimEnd());
			continue;
		}

		// 7. Default: any remaining content (fallback)
		out.wrapped(theme.fg("muted", rawLine));
	}
}
