// pi's goal settings, as rows the Goal view can draw. The list and the rules are the core's.
// Built by scripts/build-roam.mjs from src/core.ts, which gives it its types.
// @ts-ignore
import * as built from "../dist/core.js";
import type { SettingField } from "./contract.ts";

const { AUDITOR_THINKING_LEVELS, NO_PROFILE, BOOLEAN_KEYS, envOverrideFor, loadSettingsSnapshot, settingRows, settingsVerify } = built as typeof import("./core.ts");

const at = (value: unknown, path: string[]) => path.reduce<unknown>((inner, key) => (inner as Record<string, unknown> | undefined)?.[key], value);
const text = (value: unknown) => (value === undefined ? "" : Array.isArray(value) ? value.join("\n") : String(value));

/** pi's menu names these by their key in the file. */
const LABELS: Record<string, string> = {
	autoSelectSingleGoal: "pick a lone open goal by itself",
	hideUnfocusedBanner: "hide the unfocused banner",
	hideUnfocusedPrompt: "hide the unfocused reminder",
	disableContracts: "turn off completion requirements",
	disableTasks: "turn off task lists",
	subtaskDepth: "subtask depth",
	provider: "auditor model",
	thinkingLevel: "auditor thinking level",
};

export function settingsFields(cwd: string): SettingField[] {
	const snapshot = loadSettingsSnapshot(cwd);
	const profiles = { ...snapshot.global.layer.profiles, ...snapshot.project.layer.profiles };
	const fields: SettingField[] = [];
	for (const row of settingRows({ ...snapshot.value, profiles })) {
		// The auditor's and the Oracle's model are a provider and a model; each pair is one field.
		if (row.key === "model") continue;
		const pair = row.kind === "modelSelector";
		const prefix = row.path ?? [];
		const path = pair ? (row.key === "provider" ? [] : prefix) : row.path ?? [String(row.key)];
		const paths = pair ? [[...path, "provider"], [...path, "model"]] : [path];
		const value = pair
			? paths.map((each) => text(at(snapshot.value, each))).filter(Boolean).join("/")
			: BOOLEAN_KEYS.has(String(row.key)) || row.path ? text(at(snapshot.value, path) ?? "") : text((snapshot.value as unknown as Record<string, unknown>)[row.key]);
		const env = envOverrideFor(row.key as never);
		fields.push({
			key: String(row.key),
			label: LABELS[String(row.key)] ?? row.label,
			section: row.section,
			kind: pair || row.kind === "modelSelector" ? "model" : row.kind === "thinking" ? "choice" : row.kind === "positiveInteger" ? "number" : row.kind,
			paths,
			value: row.kind === "choice" && row.key === "profile" ? (snapshot.value.profile ?? NO_PROFILE) : value,
			set: {
				project: paths.some((each) => at(snapshot.project.layer, each) !== undefined),
				global: paths.some((each) => at(snapshot.global.layer, each) !== undefined),
			},
			...(row.choices ? { choices: row.choices } : row.kind === "thinking" ? { choices: [...AUDITOR_THINKING_LEVELS] } : {}),
			...(row.help ? { help: row.help } : {}),
			...(env ? { env } : {}),
			...(row.kind === "verify" ? { value: settingsVerify(cwd)?.commands.join("\n") ?? "", trusted: settingsVerify(cwd)?.trusted ?? false } : {}),
		});
	}
	return fields;
}
