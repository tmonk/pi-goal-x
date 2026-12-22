#!/usr/bin/env node
// Builds the extension into one file for Pi Roam's worker. Pi Roam loads no pi packages and allows neither
// import.meta.url nor relative lazy imports, so the build answers each of them.
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../", import.meta.url));
await build({
	absWorkingDir: root,
	entryPoints: ["extensions/goal-shell.ts"],
	outfile: "dist/roam/engine.js",
	bundle: true,
	platform: "node",
	format: "esm",
	// Pi Roam installs this one beside the plugin.
	external: ["typebox"],
	alias: {
		"@earendil-works/pi-coding-agent": "./src/shim/pi-coding-agent.js",
		"@earendil-works/pi-ai": "./src/shim/pi-ai.js",
	},
	define: { "import.meta.url": '"file:///pi-goal-x/engine.js"' },
	logLevel: "warning",
});
