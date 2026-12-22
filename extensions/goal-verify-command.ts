import { spawn, type ChildProcess } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import * as path from "node:path";
import { otherMachines } from "./goal-startup.ts";
import { resolveAgentDir } from "./settings/files.ts";
import { loadSettingsSnapshot } from "./settings/resolve.ts";

/**
 * A goal can name a command that must pass before the auditor runs:
 *
 *   Verification contract: tests pass. Verify command: `npm test`
 *
 * The command is shell text from a goal file, so it only runs after the user
 * has seen it. Confirming a draft or a tweak, or typing /goal-direct, trusts
 * the command. The trust list lives in the user's agent folder, never in the
 * project, so a goal file that arrives with a repository cannot trust itself.
 */

const COMMAND_RE = /verify command:\s*`([^`\n]+)`/i;
const VERIFY_TIMEOUT_MS = 5 * 60_000;
const OUTPUT_TAIL_CHARS = 2000;

export function extractVerifyCommand(contract: string | undefined): string | undefined {
	const command = contract ? COMMAND_RE.exec(contract)?.[1]?.trim() : undefined;
	return command || undefined;
}

function trustFile(cwd: string, env: NodeJS.ProcessEnv = process.env): string {
	return path.join(resolveAgentDir(env, undefined, cwd), "pi-goal-x-trusted-verify.json");
}

function trustKey(cwd: string, command: string): string {
	return createHash("sha256").update(`${path.resolve(otherMachines.get(cwd)?.folder ?? cwd)}\0${command}`).digest("hex");
}

function readTrusted(cwd: string): string[] {
	try {
		const parsed: unknown = JSON.parse(fs.readFileSync(trustFile(cwd), "utf8"));
		return Array.isArray(parsed) ? parsed.filter((v): v is string => typeof v === "string") : [];
	} catch {
		return [];
	}
}

export function isVerifyCommandTrusted(cwd: string, command: string): boolean {
	return readTrusted(cwd).includes(trustKey(cwd, command));
}

/** Add commands to the trust list. Failure to save only means they will not run. */
function trust(cwd: string, commands: string[]): void {
	const trusted = readTrusted(cwd);
	const added = commands.map(command => trustKey(cwd, command)).filter(key => !trusted.includes(key));
	if (!added.length) return;
	try {
		const file = trustFile(cwd);
		fs.mkdirSync(path.dirname(file), { recursive: true });
		fs.writeFileSync(file, `${JSON.stringify([...trusted, ...added].slice(-200))}\n`, { mode: 0o600 });
	} catch {
		// Not saved: the commands stay untrusted and are skipped.
	}
}

/** The `verify` setting: its commands, which file they came from, and whether they may run. */
export function settingsVerify(cwd: string): { commands: string[]; from: "global" | "project"; trusted: boolean } | undefined {
	const snapshot = loadSettingsSnapshot(cwd);
	const commands = snapshot.value.verify;
	if (!commands) return undefined;
	const source = snapshot.provenance.get("verify")?.source;
	// A profile is read from the project file when the project defines it, else from the global one.
	const from = source === "project" || (source === "profile" && snapshot.project.layer.profiles?.[snapshot.value.profile!]) ? "project" : "global";
	return { commands, from, trusted: from === "global" || commands.every(command => isVerifyCommandTrusted(cwd, command)) };
}

/** Remember that the user saw these commands for this project: the goal's own, and a project `verify` list. */
export function trustVerifyCommand(cwd: string, contract: string | undefined, notify?: (message: string) => void): void {
	const command = extractVerifyCommand(contract);
	if (command) trust(cwd, [command]);
	const list = settingsVerify(cwd);
	if (list?.from !== "project" || list.trusted) return;
	trust(cwd, list.commands);
	notify?.(`Trusted the verify commands in the project settings: ${list.commands.join(", ")}`);
}

/** Kill a shell command and everything it started. */
export function killProcessGroup(child: ChildProcess): void {
	try { if (child.pid && process.platform !== "win32") process.kill(-child.pid, "SIGKILL"); else child.kill("SIGKILL"); }
	catch { child.kill("SIGKILL"); }
}

export interface VerifyResult {
	ok: boolean;
	exitCode: number | null;
	timedOut: boolean;
	/** The end of the combined output, capped. */
	output: string;
}

/** Run the command in the project folder. Only the tail of the output is kept. */
export function runVerifyCommand(cwd: string, command: string, timeoutMs = VERIFY_TIMEOUT_MS, signal?: AbortSignal): Promise<VerifyResult> {
	return new Promise(resolve => {
		let tail = "";
		let timedOut = false;
		const child = spawn(command, { cwd, shell: true, stdio: ["ignore", "pipe", "pipe"], windowsHide: true, detached: process.platform !== "win32" });
		const keep = (chunk: Buffer) => { tail = (tail + chunk.toString("utf8")).slice(-OUTPUT_TAIL_CHARS * 2); };
		child.stdout.on("data", keep);
		child.stderr.on("data", keep);
		// The shell starts the command as a child of its own. Kill the whole group, or that child
		// keeps the output pipes open and the result waits until it exits by itself.
		const stop = () => killProcessGroup(child);
		const timer = setTimeout(() => { timedOut = true; stop(); }, timeoutMs);
		signal?.addEventListener("abort", stop, { once: true });
		if (signal?.aborted) stop();
		const finish = (exitCode: number | null) => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", stop);
			resolve({ ok: exitCode === 0 && !timedOut, exitCode, timedOut, output: tail.trim().slice(-OUTPUT_TAIL_CHARS) });
		};
		child.on("error", error => { tail += String(error); finish(null); });
		child.on("close", code => finish(code));
	});
}
