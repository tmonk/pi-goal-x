/**
 * Box drawing and text layout for the dashboard renderers. Everything that
 * fits, pads or truncates a line lives here, so the section renderers only say
 * what to show. Every helper keeps lines within the requested terminal width.
 */

import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";
import { lookOf } from "./dashboard-look.ts";
import { truncateToWidth, wrapTextWithAnsi } from "./text-cache.ts";

// mdLink is deliberately excluded: the chrome must stay neutral gray, not
// blue-tinged ("more grey than blue").
export type RenderColor = Extract<ThemeColor, "accent" | "warning" | "success" | "error" | "dim" | "muted" | "text" | "mdHeading">;

/** Narrowest width the dashboards lay out for; anything smaller is widened. */
export const MIN_BOX_WIDTH = 10;

/** Cut a string to `width` columns, adding an ellipsis only when it is cut. */
export function fit(value: string, width: number): string {
	return visibleWidth(value) > width ? truncateToWidth(value, width, "…") : value;
}

/** Clamp every rendered line to the terminal width (a last safety net). */
export function clampLinesToWidth(lines: string[], width: number): string[] {
	return lines.map((line) => (visibleWidth(line) > width ? truncateToWidth(line, width, "…") : line));
}

// ── colour helpers ──────────────────────────────────────────────────────────

export function muted(theme: Theme, value: string): string {
	return theme.fg("muted", value);
}

export function dim(theme: Theme, value: string): string {
	return theme.fg("dim", value);
}

export function accent(theme: Theme, value: string): string {
	return theme.fg("accent", value);
}

export function success(theme: Theme, value: string): string {
	return theme.fg("success", value);
}

/** Amber, used for pending tasks and the budget gauge. */
export function amber(theme: Theme, value: string): string {
	return theme.fg("mdHeading", value);
}

/** Quiet chrome text, the theme's neutral gray. */
export function frame(theme: Theme, value: string): string {
	return theme.fg("muted", value);
}

// ── progress bars ───────────────────────────────────────────────────────────

export function progressBar(theme: Theme, pct: number, barWidth: number): string {
	const safeBar = Math.max(2, barWidth);
	let filled = Math.min(safeBar, Math.max(0, Math.round((pct / 100) * safeBar)));
	// A bar never reads as empty once work has started, or as full before it is done.
	if (pct > 0 && filled === 0) filled = 1;
	if (pct < 100 && filled === safeBar) filled = safeBar - 1;
	const style = lookOf(theme).bar;
	const [on, off] = style === "blocks" ? ["█", "░"] : style === "ascii" ? ["#", "-"] : ["━", "━"];
	const bar = `${theme.fg("success", on.repeat(filled))}${theme.fg("dim", off.repeat(safeBar - filled))}`;
	return style === "ascii" ? `[${bar}]` : bar;
}

// ── layout modes ────────────────────────────────────────────────────────────

export type LayoutMode = "wide" | "medium" | "narrow" | "minimal";

export function layoutMode(width: number): LayoutMode {
	if (width >= 100) return "wide";
	if (width >= 70) return "medium";
	if (width >= 50) return "narrow";
	return "minimal";
}

export interface LayoutSpec {
	barWidth: number;
	/** Compact progress bar width inside the Tasks header row (bar at the end). */
	headerBarWidth: number;
	/** Subtask progress bar width inside the Tasks header row, beside the task
	 * bar (minimal omits the segment, so the value is unused there). */
	subtaskBarWidth: number;
	showPath: boolean;
	showPauseAction: boolean;
	footerHint: string;
}

export function specFor(mode: LayoutMode): LayoutSpec {
	switch (mode) {
		case "wide":
			return { barWidth: 26, headerBarWidth: 8, subtaskBarWidth: 4, showPath: true, showPauseAction: true, footerHint: "Ctrl+Shift+T: expand tasks" };
		case "medium":
			return { barWidth: 18, headerBarWidth: 6, subtaskBarWidth: 3, showPath: true, showPauseAction: true, footerHint: "Ctrl+Shift+T: expand tasks" };
		case "narrow":
			return { barWidth: 12, headerBarWidth: 5, subtaskBarWidth: 2, showPath: false, showPauseAction: false, footerHint: "Ctrl+Shift+T: expand" };
		case "minimal":
			return { barWidth: 8, headerBarWidth: 4, subtaskBarWidth: 2, showPath: false, showPauseAction: false, footerHint: "Ctrl+Shift+T: expand" };
	}
}

// ── the panel ───────────────────────────────────────────────────────────────

/** A coloured edge on the left and a softly shaded background, instead of box lines. */
export type PanelShade = "panel" | "band";

const SHADE_TOKEN = { panel: "customMessageBg", band: "selectedBg" } as const;

/** Background for a panel row. Themes without background support (and plain test themes) get the text unchanged. */
function shade(theme: Theme, kind: PanelShade, value: string): string {
	return (typeof theme.bg === "function" && theme.bg(SHADE_TOKEN[kind], value)) || value;
}

/** The status label. Filled by default (reverse video swaps the colour onto the background); plain themes get brackets. */
export function pill(theme: Theme, color: RenderColor, label: string): string {
	const style = lookOf(theme).pill;
	if (style === "text") return theme.fg(color, theme.bold ? theme.bold(label) : label);
	return style === "filled" && typeof theme.inverse === "function" ? theme.inverse(theme.fg(color, ` ${label} `)) : theme.fg(color, `[${label}]`);
}

/**
 * One panel at one width. Rows are `▌ content ` over a shaded background: the
 * edge shows the state colour, there are no box lines to line up. The methods
 * return finished lines (padding and truncation included), so a section
 * renderer never does width maths. With `borders` off the same rows are plain
 * text.
 */
export class Box {
	/** Total panel width, never below MIN_BOX_WIDTH. */
	readonly width: number;
	/** Columns for content: the width less the edge cell and one space either side. */
	readonly inner: number;

	readonly theme: Theme;
	/** false draws the same rows as plain text: no edge, no shading. */
	readonly borders: boolean;
	/** "panel" (the default), "box" for box lines, or "plain". */
	readonly style: "panel" | "box" | "plain";
	/** Colour of the left edge. */
	readonly edge: RenderColor;

	constructor(theme: Theme, width: number, borders = true, edge: RenderColor = "muted") {
		this.theme = theme;
		this.style = borders ? lookOf(theme).style : "plain";
		this.borders = this.style !== "plain";
		this.edge = edge;
		this.width = Math.max(MIN_BOX_WIDTH, width);
		this.inner = this.style === "box" ? this.width - 4 : this.borders ? this.width - 3 : this.width;
	}

	private edgeColor(value: string): string {
		return this.theme.fg(lookOf(this.theme).edge ? "edge" as RenderColor : this.edge, value);
	}

	/** The top and bottom lines of the box style; nothing in the other styles. */
	top(): string[] {
		return this.style === "box" ? [this.edgeColor(`╭${"─".repeat(this.width - 2)}╮`)] : [];
	}

	bottom(): string[] {
		return this.style === "box" ? [this.edgeColor(`╰${"─".repeat(this.width - 2)}╯`)] : [];
	}

	/** One shaded row: edge, a space, the content cut and padded to the inner width, a space. */
	row(content: string, kind: PanelShade = "panel"): string {
		// Truncation closes colours with a full reset, which would also drop the row's shading.
		const text = fit(content, this.inner).replaceAll("\x1b[0m", "\x1b[22;23;24;27;39m");
		const pad = " ".repeat(Math.max(0, this.inner - visibleWidth(text)));
		if (this.style === "box") {
			const side = this.edgeColor("│");
			return `${side}${kind === "band" ? shade(this.theme, kind, ` ${text}${pad} `) : ` ${text}${pad} `}${side}`;
		}
		const edge = shade(this.theme, kind, this.edgeColor("▌"));
		return `${edge}${shade(this.theme, kind, ` ${text}${pad} `)}`;
	}

	/** An empty shaded row, for breathing room. */
	blank(): string {
		return this.borders && lookOf(this.theme).spacing ? this.row("") : "";
	}

	/** Left text and right text on one row; the right text survives and the left is cut first. */
	spread(left: string, right = ""): string {
		if (!right) return left;
		const gap = Math.max(2, this.inner - visibleWidth(left) - visibleWidth(right));
		const budget = this.inner - visibleWidth(right) - 2;
		return budget < 4 ? fit(left, this.inner) : `${fit(left, Math.max(4, budget))}${" ".repeat(Math.max(2, gap))}${right}`;
	}

	/** Left text and right text on one plain row (no panel). */
	private plain(left: string, right = ""): string {
		const r = right ? ` ${right}` : "";
		const l = fit(left, Math.max(0, this.width - visibleWidth(r)));
		return `${l}${" ".repeat(Math.max(0, this.width - visibleWidth(l) - visibleWidth(r)))}${r}`;
	}

	/** Title row, with optional meta on the right. */
	header(left: string, right = ""): string {
		return this.borders ? this.row(this.spread(left, right)) : this.plain(left, right);
	}

	/** One content row, truncated and padded to fit. */
	line(content: string): string {
		return this.borders ? this.row(content) : fit(content, this.width);
	}

	/** A highlighted row, for the current task. */
	band(content: string): string {
		return this.borders ? this.row(content, "band") : fit(content, this.width);
	}

	/** Section label with optional right-side content. The right content always survives; the label truncates when tight. */
	rule(label: string, right = ""): string {
		const text = this.theme.bold ? this.theme.bold(muted(this.theme, label)) : muted(this.theme, label);
		return this.borders ? this.row(this.spread(text, right)) : this.plain(muted(this.theme, label), right);
	}

	/** Last row: a hint on the left and an optional right slot. The right slot survives and the hint truncates when tight. */
	footer(content: string, right = ""): string {
		// Without borders an empty footer is an empty string, which the renderer drops.
		if (!this.borders) return content || right ? this.plain(muted(this.theme, content), right) : "";
		return content || right ? this.row(this.spread(dim(this.theme, content), right)) : this.blank();
	}

	/** Wrap long contract or evidence text to the inner width, label on the first row. */
	wrapped(label: string, text: string): string[] {
		const inner = Math.max(4, this.inner);
		const prefix = label ? `${label}: ` : "";
		const indent = " ".repeat(visibleWidth(prefix));
		const segments = wrapTextWithAnsi(text.replace(/\s+/g, " ").trim(), Math.max(8, inner - visibleWidth(prefix)));
		return segments.map((segment, index) => this.line(muted(this.theme, index === 0 ? `${prefix}${segment}` : `${indent}${segment}`)));
	}
}
