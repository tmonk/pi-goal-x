/** The /goal-status lines for profiles, hooks, verify, schedule and sinks. Empty when none is set. */
import { loadSettingsSnapshot } from "./settings/resolve.ts";
import { settingsVerify } from "./goal-verify-command.ts";
import { t } from "./i18n/index.ts";
import { inTurn } from "./goal-startup.ts";

export async function extensibilityStatusLines(cwd: string): Promise<string[]> {
	const { value, provenance, global, project } = loadSettingsSnapshot(cwd);
	const lines: string[] = [];
	const names = Object.keys({ ...global.layer.profiles, ...project.layer.profiles });
	if (value.profile || names.length) lines.push(`  ${t("profile")}: ${value.profile ?? t("(none)")} (${provenance.get("profile")?.source ?? "default"}); ${names.length ? names.join(", ") : t("no profiles")}`);
	const verify = settingsVerify(cwd);
	if (verify) lines.push(`  verify: ${verify.commands.join(", ")} (${t("{from} settings, {state}", { from: verify.from, state: verify.trusted ? t("trusted") : t("not trusted: confirm a goal or use /goal-settings") })})`);
	const schedule = Object.entries(value.schedule ?? {}).map(([key, setting]) => `${key} ${setting} (${provenance.get(`schedule.${key}`)?.source})`);
	if (schedule.length) lines.push(`  schedule: ${schedule.join(", ")}`);
	if (value.hooks || value.sinks) {
		const { outboundStatus } = await inTurn(() => import("./goal-outbound.ts"));
		const { dropped, problems } = outboundStatus();
		if (value.hooks) lines.push(`  hooks: ${Object.keys(value.hooks).join(", ")}${dropped ? `; ${t("{n} dropped while four were running", { n: dropped })}` : ""}`);
		if (value.sinks) lines.push(`  sinks: ${Object.keys(value.sinks).join(", ")}`);
		for (const [where, problem] of Object.entries(problems)) lines.push(`  ${t("problem")} ${where}: ${problem}`);
	}
	return lines;
}
