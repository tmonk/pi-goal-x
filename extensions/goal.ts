import * as fs from "node:fs";
import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import * as ai from "@earendil-works/pi-ai";
import * as agent from "@earendil-works/pi-coding-agent";
import * as tui from "@earendil-works/pi-tui";
import * as typebox from "typebox";

/**
 * pi-goal entry. A published package has the extension compiled to plain
 * JavaScript in dist/ (see scripts/build-dist.mjs), which loads without
 * transpiling. A git checkout has only the TypeScript, so it loads goal-shell.ts.
 * Either way the code is the same.
 */
export default async function goalExtension(pi: ExtensionAPI, ...rest: unknown[]): Promise<void> {
	const built = new URL("../dist/shell.js", import.meta.url);
	let shell: { default: (pi: ExtensionAPI, ...rest: never[]) => unknown };
	if (fs.existsSync(built)) {
		// pi's packages are handed to the compiled code, so it shares pi's own copies.
		(globalThis as Record<symbol, unknown>)[Symbol.for("pi-goal-x.host")] = {
			"@earendil-works/pi-ai": ai, "@earendil-works/pi-coding-agent": agent, "@earendil-works/pi-tui": tui, typebox,
		};
		// The time in the address makes a reload pick up a new build.
		shell = await import(`${built.href}?${fs.statSync(built).mtimeMs}`);
	} else {
		shell = await import("./goal-shell.ts");
	}
	await shell.default(pi, ...(rest as never[]));
}
