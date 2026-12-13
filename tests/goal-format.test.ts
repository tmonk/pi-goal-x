/** How goal messages and tool results read in the transcript. */
import test from "node:test";
import assert from "node:assert/strict";
import { auditorReportText } from "../extensions/goal-policy.ts";
import { renderGoalAuditEvent, renderGoalEvent, renderGoalResult } from "../extensions/goal-format.ts";
import { createMockTheme } from "./support/tui-test-utils.ts";

const theme = createMockTheme();
const text = (component: { render(width: number): readonly string[] }) => component.render(200).map(line => line.trimEnd()).join("\n").trim();

test("a checkpoint is one quiet line until it is expanded", () => {
	const details = { kind: "checkpoint", goalId: "g1", status: "active", objective: "Ship it" };
	assert.match(text(renderGoalEvent({ details } as never, { expanded: false }, theme)), /^Goal checkpoint$/);
	const open = text(renderGoalEvent({ details } as never, { expanded: true }, theme));
	assert.match(open, /Status: running/);
	assert.match(open, /Objective: Ship it/);
	assert.match(open, /Goal id: g1/);
});

test("an old checkpoint keeps every status it was written with", () => {
	for (const [status, label] of [["paused", "paused"], ["blocked", "blocked"], ["budget_limited", "budget limited"], ["complete", "complete"]] as const) {
		const open = text(renderGoalEvent({ details: { kind: "checkpoint", goalId: "g", status, currentGoalId: "h", currentStatus: status } } as never, { expanded: true }, theme));
		assert.match(open, new RegExp(`Status: ${label}`));
		assert.match(open, new RegExp(`Current: h \\(${label}\\)`));
	}
});

test("a checkpoint with damaged details still renders", () => {
	for (const details of [undefined, null, "text", 7, { kind: 3, goalId: {}, status: "nope", timestamp: "late", currentStatus: null }]) {
		const open = text(renderGoalEvent({ details } as never, { expanded: true }, theme));
		assert.match(open, /Status: unknown/);
		assert.match(open, /Goal id: unknown/);
	}
	assert.match(text(renderGoalEvent({ details: { kind: "stale", goalId: "g" } } as never, { expanded: false }, theme)), /stale checkpoint/);
	assert.match(text(renderGoalEvent({ details: { kind: "checkpoint", goalId: "g", currentGoalId: null, currentStatus: "active" } } as never, { expanded: true }, theme)), /Current: none \(active\)/);
});

test("audit events show their phase and their own text", () => {
	for (const [phase, heading] of [["started", "Goal audit started"], ["approved", "Goal audit approved"], ["rejected", "Goal audit rejected"], ["skipped", "Goal audit skipped"]] as const) {
		assert.match(text(renderGoalAuditEvent({ content: "Details here.", details: { phase, goalId: "g" } }, { expanded: false }, theme)), new RegExp(`^${heading}\\nDetails here\\.$`));
	}
	assert.equal(text(renderGoalAuditEvent({}, { expanded: false }, theme)), "Goal audit started\nGoal audit started.");
});

test("an audit report is drawn as Markdown, without its verdict marker", () => {
	const report = "**Verdict: met.**\n\n| Check | Result |\n|---|---|\n| tests | `pass` |";
	assert.equal(auditorReportText(`${report}\n\n<approved/>\n`), report);
	assert.equal(auditorReportText("No.\n<disapproved/>"), "No.");
	assert.equal(auditorReportText("I would only emit <approved/> if it held."), "I would only emit <approved/> if it held.");
	const shown = text(renderGoalAuditEvent({ content: report, details: { phase: "approved", goalId: "g" } }, { expanded: false }, theme));
	assert.match(shown, /^Goal audit approved\nVerdict: met\./);
	assert.doesNotMatch(shown, /\*\*|`|\|---/);
	assert.match(shown, /│ tests/);
});

test("a goal tool result shows its heading, and the full reason only when expanded", () => {
	const content = [{ type: "text", text: "Goal blocked. Waiting." }];
	assert.equal(text(renderGoalResult({ content }, undefined, theme)), "Goal blocked. Waiting.");
	assert.equal(text(renderGoalResult({ content, details: { resultDetail: "Because of X." } }, { expanded: false }, theme)), "Goal blocked. Waiting.");
	assert.equal(text(renderGoalResult({ content, details: { resultDetail: "Because of X." } }, { expanded: true }, theme)), "Goal blocked. Waiting.\nBecause of X.");
	assert.equal(text(renderGoalResult({ content: [] }, undefined, theme)), "");
	for (const heading of ["Goal audit approved.", "Goal completion rejected: no.", "Goal complete.", "Goal paused.", "Goal aborted.", "Goal confirmed and created."]) {
		assert.equal(text(renderGoalResult({ content: [{ type: "text", text: heading }], details: { goal: { objective: "x" } } }, undefined, theme)), heading);
	}
});
