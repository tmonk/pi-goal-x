#!/usr/bin/env node
// Builds the goal core for the Pi Roam plugin (roam/src/core.ts) into roam/dist/core.js. Terminal drawing and pi's own
// packages are left out: the worker never calls them.
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

/** pi's packages, and the files that draw in the terminal or load a module of the user's by path. */
const LEFT_OUT = /^@earendil-works\/|(\/widgets\/|questionnaire\/(context|keys|render|state)|questionnaire|dialog|settings-menu|terminal-input|key-match|goal-render|goal-user-module)[^/]*(\.ts)?$/;

/**
 * Dashboard files that only work things out, which the Roam panel shares, and the drafting questions, which fall back
 * from the terminal dialog to plain questions.
 */
const KEPT = /\/(goal-dashboard-model|dashboard-format|goal-questionnaire|basic-dialogs)\.ts$/;

await build({
	absWorkingDir: fileURLToPath(new URL("../", import.meta.url)),
	entryPoints: ["roam/src/core.ts"],
	outfile: "roam/dist/core.js",
	bundle: true,
	platform: "node",
	format: "esm",
	define: { "import.meta.url": '"file:///pi-goal-x/core.js"' },
	plugins: [{
		name: "leave-out",
		setup(build) {
			build.onResolve({ filter: LEFT_OUT }, (args) => (KEPT.test(args.path) ? undefined : { path: args.path, namespace: "left-out" }));
			// CommonJS, so that any name can be imported from it.
			build.onLoad({ filter: /.*/, namespace: "left-out" }, () => ({ contents: "module.exports = {};", loader: "js" }));
		},
	}],
	logLevel: "warning",
});
