// An approval only counts if the auditor's report says it looked at the tests.
// Otherwise the goal goes back to the agent with the reason.
//
//   { "module": "~/.pi/agent/audit-needs-tests.mjs" }

export function onAuditResult(result) {
	if (result.verdict === "approved" && !/\btests?\b/i.test(result.report)) {
		return { block: "The auditor approved without mentioning the tests. Run them and report the result." };
	}
}
