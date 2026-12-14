/**
 * How each API Pi can send a request treats the prompt cache, and the one rule a goal request must keep for it.
 *
 * - prefix: the provider reads the longest prefix it has seen. A request may end with text the next one drops,
 *   so the request before must match up to its last message.
 * - continuation: the provider continues from the request before (Pi's Codex provider sends only the new
 *   messages over its WebSocket, pi-claude-bridge extends one session). The next request must start with the
 *   whole request before it, so nothing may end a request that the next one drops (#213, #256).
 *
 * `tests/goal-cache-rules.test.ts` checks that every API in the installed Pi is listed here, and that an API
 * which sends a continuation id is listed as a continuation. A new API, or a new continuation, fails that
 * test until it is classified, which is how the next #256 gets caught before a user sees it.
 */
import assert from "node:assert/strict";

export type CacheRule = "prefix" | "continuation";

/** Every `KnownApi` of Pi. Stateless (`store: false`, the whole conversation in each request) unless noted. */
export const API_RULES: Record<string, CacheRule> = {
	"openai-completions": "prefix",
	"mistral-conversations": "prefix",
	"openai-responses": "prefix",
	"azure-openai-responses": "prefix",
	"openai-codex-responses": "continuation",
	"anthropic-messages": "prefix",
	"bedrock-converse-stream": "prefix",
	"google-generative-ai": "prefix",
	"google-vertex": "prefix",
	"google-interactions": "prefix",
	"pi-messages": "prefix",
};

/** Providers outside Pi that replay history into a session which keeps what it is sent. */
export const EXTERNAL_PROVIDER_RULES: Record<string, CacheRule> = { "claude-bridge": "continuation" };

export interface ModelConfig { name: string; model: { provider: string; id: string; api?: string } | undefined; rule: CacheRule }

/** One model per API and per external provider, plus a host that names no model. */
export function modelConfigs(): ModelConfig[] {
	return [
		{ name: "no model", model: undefined, rule: "prefix" },
		...Object.entries(API_RULES).map(([api, rule]) => ({ name: api, model: { provider: `via-${api}`, id: "m", api }, rule })),
		...Object.entries(EXTERNAL_PROVIDER_RULES).map(([provider, rule]) => ({ name: provider, model: { provider, id: "m", api: "anthropic-messages" }, rule })),
	];
}

function sharedLength(a: unknown[], b: unknown[]): number {
	let i = 0;
	while (i < a.length && i < b.length && JSON.stringify(a[i]) === JSON.stringify(b[i])) i++;
	return i;
}

/** The request before must be kept, whole for a continuation, or up to its request-only last message for a prefix cache. */
export function assertRule(rule: CacheRule, before: unknown[], after: unknown[], what: string): void {
	const needed = rule === "continuation" ? before.length : before.length - 1;
	const shared = sharedLength(before, after);
	assert.ok(shared >= needed, `${what}: the request before is not kept (${shared} of ${before.length} messages shared, ${rule} rule); the first difference: ${JSON.stringify(after[shared])?.slice(0, 200)} against ${JSON.stringify(before[shared])?.slice(0, 200)}`);
}
