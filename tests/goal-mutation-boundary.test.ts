/**
 * Source-level contract: GoalService is the sole mutation boundary.
 *
 * Stage 1 exit criterion: no extension module writes goal files directly or
 * appends ledger events directly — every mutation routes through `GoalService`
 * (extensions/goal-service.ts), which owns the ordered write→ledger→archive→memory
 * pipeline. The thin installer (goal.ts) delegates all state to the GoalCore
 * (goal-state.ts and its services); handlers live in the tools/commands/events/widget modules.
 */

import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, it } from "node:test";
import assert from "node:assert/strict";

const here = path.dirname(fileURLToPath(import.meta.url));
const extensionsDir = path.join(here, "..", "extensions");

// Every extension module except the storage owners: GoalService is the only
// mutation boundary, and goal-files/goal-ledger implement the primitives.
// goal-ledger-sink.ts is the best-effort ledger append that GoalService calls
// for every write; it holds the retry loop and nothing else, so it owns the
// ledger primitive on the service's behalf.
const MUTATION_OWNERS = new Set(["goal-service.ts", "goal-ledger-sink.ts", "goal-ledger.ts", path.join("storage", "goal-files.ts")]);
const implementationSources = (readdirSync(extensionsDir, { recursive: true }) as string[])
	.filter((name) => name.endsWith(".ts") && !MUTATION_OWNERS.has(name))
	.map((name) => readFileSync(path.join(extensionsDir, name), "utf8"))
	.join("\n");

// Mutation primitives that must NOT be invoked from implementation modules directly.
const FORBIDDEN_CALL_SITES = [
	"writeActiveGoalFile(",
	"archiveGoalFile(",
	"atomicWriteGoalFile(",
	"appendGoalEvent(",
	"ensureDirectory(",
	"safeUnlinkGoalFile(",
];

describe("goal mutation boundary", () => {
	it("routes every goal-file write and ledger append through GoalService", () => {
		const hits = FORBIDDEN_CALL_SITES.filter((primitive) => implementationSources.includes(primitive));
		assert.deepEqual(hits, [], `implementation modules must not call mutation primitives directly; found: ${hits.join(", ")}`);
	});

	it("does not import the mutation primitives from storage/goal-ledger", () => {
		const imports = implementationSources.match(/import\s*\{[^}]*\} from ["']\.\/(?:storage\/)?goal-(?:files|ledger)\.ts["']/g) ?? [];
		for (const block of imports) {
			for (const primitive of FORBIDDEN_CALL_SITES.map((p) => p.replace("(", ""))) {
				assert.equal(block.includes(primitive), false, `implementation modules must not import ${primitive}`);
			}
		}
	});

	it("instantiates the GoalService and uses it for persistence", () => {
		const read = (name: string) => readFileSync(path.join(extensionsDir, name), "utf8");
		assert.ok(read("goal-state.ts").includes("new GoalService("), "goal-state.ts must construct the GoalService");
		const services = ["goal-lifecycle.ts", "goal-progress.ts", "goal-focus.ts", "goal-watch.ts"].map(read).join("\n");
		assert.ok(services.includes("goalService.persist("), "the core services must persist through the service");
		assert.ok(services.includes("goalService.apply("), "the core services must mutate through the service");
		assert.ok(services.includes("goalService.appendEvents("), "the core services must append ledger events through the service");
	});

	it("goal-shell.ts is a thin installer with no direct mutation or ledger calls", () => {
		const goalTs = readFileSync(path.join(extensionsDir, "goal-shell.ts"), "utf8");
		for (const primitive of FORBIDDEN_CALL_SITES) {
			assert.equal(goalTs.includes(primitive), false, `goal-shell.ts must not call ${primitive}`);
		}
		assert.equal(goalTs.includes("goalService."), false, "goal-shell.ts must not reference the service directly");
		assert.equal(goalTs.includes("appendEvents"), false, "goal.ts must not append ledger events");
	});

	it("the engine installs the shared core", () => {
		const engineTs = readFileSync(path.join(extensionsDir, "goal-engine.ts"), "utf8");
		assert.ok(engineTs.includes("createGoalCore("), "goal-engine.ts must install the core");
	});
});
