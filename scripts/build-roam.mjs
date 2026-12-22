#!/usr/bin/env node
// Builds the goal core for the Pi Roam plugin (roam/src/core.ts) into roam/dist/core.js. Terminal drawing and pi's own
// packages are left out: the worker never calls them.
import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

/** pi's packages, and the files that draw in the terminal. */
const LEFT_OUT = /^@earendil-works\/|(\/widgets\/|questionnaire\/(context|keys|render|state)|questionnaire|dialog|settings-menu|terminal-input|key-match|goal-render)[^/]*(\.ts)?$/;

/**
 * Dashboard files that only work things out, which the Roam panel shares, and the drafting questions, which fall back
 * from the terminal dialog to plain questions.
 */
const KEPT = /\/(goal-dashboard-model|dashboard-format|goal-questionnaire|basic-dialogs)\.ts$/;

const root = fileURLToPath(new URL("../", import.meta.url));

/** The `Type.` builders the goal core calls. All of typebox is a third of the bundle, which every worker start loads. */
async function builders() {
	const names = new Set();
	for (const file of await readdir(join(root, "extensions"), { recursive: true })) {
		if (!file.endsWith(".ts")) continue;
		for (const [, name] of (await readFile(join(root, "extensions", file), "utf8")).matchAll(/\bType\.([A-Z]\w*)/g)) names.add(name);
	}
	return [...names].sort().join(", ");
}

await build({
	absWorkingDir: root,
	entryPoints: ["roam/src/core.ts"],
	outfile: "roam/dist/core.js",
	bundle: true,
	platform: "node",
	format: "esm",
	define: { "import.meta.url": '"file:///pi-goal-x/core.js"' },
	plugins: [{
		name: "leave-out",
		setup(build) {
			build.onResolve({ filter: /^typebox$/ }, () => ({ path: "typebox", namespace: "builders" }));
			build.onLoad({ filter: /.*/, namespace: "builders" }, async () => {
				const names = await builders();
				return { contents: `import { ${names} } from "typebox/type"; export const Type = { ${names} };`, resolveDir: root };
			});
			build.onResolve({ filter: LEFT_OUT }, (args) => (KEPT.test(args.path) ? undefined : { path: args.path, namespace: "left-out" }));
			// Roam refuses a dynamic import of a file by path, so your module is loaded with require, which takes ES modules too.
			// An edited module is read again after Pi Roam restarts.
			build.onLoad({ filter: /goal-user-module\.ts$/ }, async (args) => {
				const source = await readFile(args.path, "utf8");
				const contents = source.replace(/await import\(`\$\{pathToFileURL\(entry\.file\)\.href\}\?v=\$\{version\}`\)/, 'process.getBuiltinModule("node:module").createRequire(entry.file)(entry.file)');
				if (contents === source) throw new Error("goal-user-module.ts no longer loads a module the way this build replaces");
				return { contents, loader: "ts" };
			});
			// CommonJS, so that any name can be imported from it.
			build.onLoad({ filter: /.*/, namespace: "left-out" }, () => ({ contents: "module.exports = {};", loader: "js" }));
		},
	}],
	logLevel: "warning",
});
