// The goal logic is shared with hosts other than pi (docs: the Pi Roam design). Only the files below, which draw in
// the terminal or start pi sessions, may import a pi package at run time; `import type` is erased and allowed.
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { dirname, join, sep } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const PI_ONLY = [
	// terminal drawing and keys
	"goal-dialog-controls.ts",
	"goal-key-match.ts",
	"goal-questionnaire.ts",
	"goal-proposal-render.ts",
	"goal-render.ts",
	"goal-terminal-input.ts",
	"goal-tool-defs.ts",
	"goal.ts",
	"questionnaire/context.ts",
	"questionnaire/render.ts",
	"widgets/choice-dialog.ts",
	"widgets/dashboard-box.ts",
	"widgets/goal-controls-dialog.ts",
	"widgets/goal-dashboard-renderer.ts",
	"widgets/text-cache.ts",
	// still to move behind a host interface: child sessions
	"goal-auditor.ts",
	"goal-oracle-run.ts",
];

test("only the listed files import pi at run time", () => {
	const root = fileURLToPath(new URL("../extensions/", import.meta.url));
	const pi = /^(?:import|export)(?!\s+type\b)(?:[^;"]*?\sfrom)?\s+"@earendil-works\/|import\(\s*"@earendil-works\/[^"]+"\s*\)(?!\.)/m;
	const importing = (readdirSync(root, { recursive: true }) as string[])
		.filter((file) => file.endsWith(".ts") && pi.test(readFileSync(join(root, file), "utf8")))
		.map((file) => file.split(sep).join("/"));
	assert.deepEqual(importing.sort(), [...PI_ONLY].sort());
});

// What another host loads for the goal's records, files, prompts, core and core tools must not reach pi through any import, lazy ones included.
test("the goal's records, files and prompts load without pi", () => {
	const root = fileURLToPath(new URL("../extensions/", import.meta.url));
	const imports = /^(?:import|export)(?!\s+type\b)(?:[^;"]*?\sfrom)?\s+"([^"]+)"|import\(\s*"([^"]+)"\s*\)(?!\.|\)\.then)/gm;
	const seen = new Set<string>();
	const reach = (file: string) => {
		if (seen.has(file)) return;
		seen.add(file);
		for (const found of readFileSync(file, "utf8").matchAll(imports)) {
			const target = (found[1] ?? found[2])!;
			assert.ok(!target.startsWith("@earendil-works/"), `${file} imports ${target}`);
			if (target.startsWith(".")) reach(join(dirname(file), target));
		}
	};
	for (const file of ["goal-record.ts", "goal-contract.ts", "goal-policy.ts", "goal-accounting.ts", "goal-ledger.ts", "goal-tool-specs.ts", "storage/goal-files.ts", "prompts/goal-prompts.ts", "goal-state.ts", "goal-core-tools.ts"]) reach(join(root, file));
});
