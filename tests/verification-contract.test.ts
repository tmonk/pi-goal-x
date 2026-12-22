/**
 * Tests for the verification contract system.
 */
import assert from "node:assert/strict";
import test from "node:test";

import { extractVerificationContract } from "../extensions/goal-contract.ts";

// ── extractVerificationContract ─────────────────────────────────────────

test("extractVerificationContract: no contract section returns objective unchanged", () => {
	const objective = "=== Goal ===\nObjective: Test\nSuccess criteria: Nothing";
	const result = extractVerificationContract(objective);
	assert.equal(result.objective, objective);
	assert.equal(result.verificationContract, undefined);
});

test("extractVerificationContract: extracts contract from objective", () => {
	const objective = `=== Goal ===
Objective: Test
Success criteria: Do the thing
Verification contract: Run npm test (0 failures), grep for remaining references`;
	const result = extractVerificationContract(objective);
	assert.equal(result.verificationContract, "Run npm test (0 failures), grep for remaining references");
	assert.ok(!result.objective.includes("Verification contract:"), "contract line should be removed from objective");
	assert.ok(result.objective.includes("Objective: Test"), "objective should still contain other sections");
	assert.ok(result.objective.includes("Success criteria: Do the thing"), "success criteria should be preserved");
});

test("extractVerificationContract: handles multi-line objective with contract at end", () => {
	const objective = [
		"=== Goal ===",
		"Objective: Refactor STP module",
		"Success criteria:",
		"- Remove dead code",
		"- All tests pass",
		"Boundaries: src/ only",
		"Verification contract: npm test passes, no remaining STP references in grep",
	].join("\n");
	const result = extractVerificationContract(objective);
	assert.equal(result.verificationContract, "npm test passes, no remaining STP references in grep");
	assert.ok(!result.objective.includes("Verification contract:"));
	assert.ok(result.objective.includes("Objective: Refactor STP module"));
	assert.ok(result.objective.includes("Boundaries: src/ only"));
});

test("extractVerificationContract: contract with empty value returns undefined", () => {
	const objective = "=== Goal ===\nObjective: Test\nVerification contract:   \nSuccess criteria: OK";
	const result = extractVerificationContract(objective);
	// Empty/whitespace-only value is not a valid contract
	assert.equal(result.verificationContract, undefined);
	// The line stays in the objective when the value is empty (regex requires non-whitespace content)
	assert.ok(result.objective.includes("Verification contract:"));
});

test("extractVerificationContract: handles Sisyphus goal format", () => {
	const objective = `=== Sisyphus Goal ===
Objective: Clean up STP
Ordered steps:
1. Remove dead code
2. Update tests
Verification contract: All tests pass (npm test, 0 failures), codebase has no references to removed methods`;
	const result = extractVerificationContract(objective);
	assert.equal(result.verificationContract, "All tests pass (npm test, 0 failures), codebase has no references to removed methods");
	assert.ok(!result.objective.includes("Verification contract:"));
	assert.ok(result.objective.includes("Ordered steps:"));
});

test("a verify command on the line under the contract joins it", () => {
	const { verificationContract } = extractVerificationContract("Do it.\nVerification contract: the tests pass.\nVerify command: `npm test`");
	assert.equal(verificationContract, "the tests pass. Verify command: `npm test`");
});
