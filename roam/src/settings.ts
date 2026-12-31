// pi's goal settings, as rows the Goal view can draw. The list and the rules are the core's.
// Built by scripts/build-roam.mjs from src/core.ts, which gives it its types.
// @ts-ignore
import * as built from "../dist/core.js";
import type { SettingField } from "./contract.ts";

const { AUDITOR_THINKING_LEVELS, NO_PROFILE, envOverrideFor, isOn, loadSettingsSnapshot, rowPaths, settingRows, settingsVerify, valueAtPath } = built as typeof import("./core.ts");

const text = (value: unknown) => (value === undefined ? "" : Array.isArray(value) ? value.join("\n") : String(value));

export function settingsFields(cwd: string): SettingField[] {
	const snapshot = loadSettingsSnapshot(cwd);
	const profiles = { ...snapshot.global.layer.profiles, ...snapshot.project.layer.profiles };
	const fields: SettingField[] = [];
	for (const row of settingRows({ ...snapshot.value, profiles })) {
		if (row.terminalOnly) continue;
		const paths = rowPaths(row);
		const value = row.kind === "boolean"
			? String(isOn(snapshot.value, row))
			: paths.map((each) => text(valueAtPath(snapshot.value, each))).filter(Boolean).join("/");
		const env = envOverrideFor(row.key as never);
		const help = [row.help, row.zero && `0 means ${row.zero}.`].filter(Boolean).join(" ");
		fields.push({
			key: String(row.key),
			label: row.label.charAt(0).toUpperCase() + row.label.slice(1),
			section: row.section,
			kind: row.kind === "modelSelector" ? "model" : row.kind === "thinking" ? "choice" : row.kind === "positiveInteger" ? "number" : row.kind,
			paths,
			value: row.key === "profile" ? (snapshot.value.profile ?? NO_PROFILE) : value,
			set: {
				project: paths.some((each) => valueAtPath(snapshot.project.layer, each) !== undefined),
				global: paths.some((each) => valueAtPath(snapshot.global.layer, each) !== undefined),
			},
			...(row.advanced ? { advanced: true } : {}),
			...(row.inverted ? { inverted: true } : {}),
			...(row.choices ? { choices: row.choices } : row.kind === "thinking" ? { choices: [...AUDITOR_THINKING_LEVELS] } : {}),
			...(help ? { help } : {}),
			...(env ? { env } : {}),
			...(row.kind === "verify" ? { value: settingsVerify(cwd)?.commands.join("\n") ?? "", trusted: settingsVerify(cwd)?.trusted ?? false } : {}),
		});
	}
	return fields;
}
