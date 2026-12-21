/**
 * The dashboard's look settings (style, colours, pill, bar, markers, times,
 * spacing). Without any of them the theme is used as it is. With them, the
 * theme is wrapped once so every row picks up the colours, and the other
 * choices are read back with `lookOf(theme)`. Display only; nothing here reaches
 * the prompt.
 */
import type { Theme, ThemeColor } from "@earendil-works/pi-coding-agent";
import type { GoalDashboardSettings } from "../settings/schema.ts";

export interface Look {
	style: "panel" | "box" | "plain";
	pill: "filled" | "text" | "brackets";
	bar: "slim" | "blocks" | "ascii";
	times: boolean;
	spacing: boolean;
	markers: { current: string; done: string; skipped: string; pending: string };
	/** true when `colors.edge` is set, so the edge uses it in every state. */
	edge: boolean;
}

export const DEFAULT_LOOK: Look = { style: "panel", pill: "filled", bar: "slim", times: true, spacing: true, markers: { current: "▸", done: "✓", skipped: "~", pending: "·" }, edge: false };

const looks = new WeakMap<object, Look>();
export const lookOf = (theme: Theme): Look => looks.get(theme) ?? DEFAULT_LOOK;

const HEX = /^#[0-9a-f]{6}$/i;
const paint = (layer: 38 | 48, hex: string, value: string): string => {
	const n = parseInt(hex.slice(1), 16);
	return `\x1b[${layer};2;${n >> 16};${(n >> 8) & 255};${n & 255}m${value}\x1b[${layer + 1}m`;
};

const wrappers = new WeakMap<object, { dash: GoalDashboardSettings; wrapped: Theme }>();

/** The theme to draw with: the same one when no look is set, a wrapper otherwise (kept while the settings object is the same). */
export function lookTheme(theme: Theme, dash: GoalDashboardSettings = {}): Theme {
	const kept = wrappers.get(theme);
	if (kept?.dash === dash) return kept.wrapped;
	const wrapped = build(theme, dash);
	if (wrapped !== theme) wrappers.set(theme, { dash, wrapped });
	return wrapped;
}

function build(theme: Theme, dash: GoalDashboardSettings): Theme {
	const { style, pill, bar, times, spacing, colors, markers } = dash;
	if (!style && !pill && !bar && times === undefined && spacing === undefined && !colors && !markers && dash.borders !== false) return theme;
	const colour = colors ?? {};
	const look: Look = {
		...DEFAULT_LOOK, ...(pill && { pill }), ...(bar && { bar }), times: times ?? true, spacing: spacing ?? true,
		style: style ?? (dash.borders === false ? "plain" : "panel"), markers: { ...DEFAULT_LOOK.markers, ...markers }, edge: !!colour.edge,
	};
	const wrapped = Object.create(theme) as Theme;
	const backgrounds: Record<string, string | undefined> = { customMessageBg: colour.panel, selectedBg: colour.band };
	wrapped.fg = (name: ThemeColor, value: string) => {
		const choice = colour[name];
		if (choice) {
			if (HEX.test(choice)) return paint(38, choice, value);
			try { return theme.fg(choice as ThemeColor, value); } catch { /* an unknown theme colour: keep the built-in one */ }
		}
		return theme.fg(name, value);
	};
	wrapped.bg = ((name: string, value: string) => {
		const choice = backgrounds[name];
		if (choice === "none") return value;
		if (choice) {
			if (HEX.test(choice)) return paint(48, choice, value);
			try { return (theme.bg as (n: string, v: string) => string)(choice, value); } catch { /* keep the built-in one */ }
		}
		return typeof theme.bg === "function" ? (theme.bg as (n: string, v: string) => string)(name, value) : "";
	}) as Theme["bg"];
	looks.set(wrapped, look);
	return wrapped;
}
