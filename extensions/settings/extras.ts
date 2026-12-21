/** Parsers for module, hooks, verify, profiles, profile, schedule and sinks. */
import { LEDGER_EVENT_TYPES } from "../goal-ledger-validate.ts";
import type { GoalSettingsLayer, SettingsDiagnostic, SettingsScope } from "./schema.ts";

type Fail = (code: SettingsDiagnostic["code"], message: string, path?: string) => void;
type ParseLayer = (raw: unknown, scope: SettingsScope, file: string) => { layer: GoalSettingsLayer; diagnostics: SettingsDiagnostic[] };

/** What a profile may set; the rest loads at start, changes tools or runs code. */
export const PROFILE_KEYS = new Set(["provider", "model", "thinkingLevel", "disabled", "auditorTimeoutMinutes", "auditorMaxToolCalls", "auditorProjectResources", "oracle", "maxIdleTurns", "maxGoalMinutes", "maxAutonomousRuns", "stallTimeoutMinutes", "schedule", "instructions", "verify", "dashboard", "draftStyle", "idleContinuationBackoff", "strictExecutionContract", "objectiveMaxChars"]);
const text = (v: unknown, max = 1000): v is string => typeof v === "string" && !!v.trim() && v.length <= max;
const int = (v: unknown, min: number, max: number) => Number.isInteger(v) && (v as number) >= min && (v as number) <= max;

export function parseExtra(layer: GoalSettingsLayer, key: string, value: unknown, scope: SettingsScope, fail: Fail, parseLayer: ParseLayer, file: string): void {
	const bad = (message: string, path = key) => fail("invalid_value", message, path);
	if (scope !== "global" && ["module", "hooks", "sinks"].includes(key)) return bad(`${key} runs code or sends data, so it is only read from the global settings file`);
	if (key === "module") {
		const list = [value].flat();
		if (!int(list.length, 1, 8) || !list.every(f => text(f))) return bad("module must be a file path or a list of up to 8");
		layer.module = Array.isArray(value) ? value.map(f => f.trim()) : (value as string).trim();
	} else if (key === "verify") {
		if (!Array.isArray(value) || !int(value.length, 1, 10) || !value.every(c => text(c, 500) && !/[\r\n]/.test(c))) return bad("verify must be 1 to 10 commands, each on one line");
		layer.verify = value.map(c => c.trim());
	} else if (key === "profile") {
		if (text(value, 32)) layer.profile = value.trim(); else bad("profile must be a profile name");
	} else if (!value || typeof value !== "object" || Array.isArray(value)) bad(`${key} must be an object`);
	else {
		const entries = Object.entries(value);
		const out: Record<string, unknown> = {};
		if (key === "profiles" && entries.length > 20) return bad("at most 20 profiles");
		for (const [name, v] of entries) {
			const path = `${key}.${name}`;
			const problem = key === "hooks" ? (LEDGER_EVENT_TYPES.includes(name) ? !text(v) && "must be a command" : "unknown")
				: key === "sinks" ? (["jsonl", "webhook", "markdown"].includes(name) ? !text(v) || (name === "webhook" && !/^https?:\/\/\S+$/.test(v)) ? "must be a path (an http or https URL for webhook)" : "" : "unknown")
				: key === "schedule" ? (name === "quietHours" ? !(typeof v === "string" && /^([01]\d|2[0-3]):[0-5]\d-([01]\d|2[0-3]):[0-5]\d$/.test(v) && v.slice(0, 5) !== v.slice(6)) && 'must look like "22:00-07:00"'
					: name === "pauseAtBudgetPercent" ? !int(v, 1, 99) && "must be a whole number from 1 to 99" : "unknown")
				: /^[a-z0-9-]{1,32}$/.test(name) ? "" : "needs a name of a-z, 0-9 and - (up to 32)";
			if (problem === "unknown") fail("unknown_key", `unknown ${key} key: ${name}`, path);
			else if (problem) bad(`${path} ${problem}`, path);
			else if (key !== "profiles") out[name] = typeof v === "string" ? v.trim() : v;
			else {
				const sub = parseLayer(v, scope, file);
				for (const d of sub.diagnostics) fail(d.code, d.message, `${path}.${d.settingPath ?? ""}`);
				for (const k of Object.keys(sub.layer)) if (!PROFILE_KEYS.has(k)) { bad(`${k} cannot be set in a profile`, `${path}.${k}`); delete (sub.layer as Record<string, unknown>)[k]; }
				out[name] = sub.layer;
			}
		}
		(layer as Record<string, unknown>)[key] = out;
	}
}
