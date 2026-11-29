import { asRecord } from "./goal-record.ts";

/**
 * Notes what changed in the request prefix between two provider requests.
 * It only reads the payload, so it costs no cache. A miss can come from outside
 * this extension, and the goal-block line alone cannot tell us that.
 */

type Snapshot = { tools: string; system: string; messages: string[]; roles: string[] };

const MAX_SESSIONS = 20;
const MARKERS = new Set(["cache_control", "cachePoint"]);

function hash(value: unknown): string {
	const text = JSON.stringify(value ?? null, (key, inner) => (MARKERS.has(key) ? undefined : inner)) ?? "";
	let h = 0x811c9dc5;
	for (let i = 0; i < text.length; i++) h = Math.imul(h ^ text.charCodeAt(i), 0x01000193);
	return `${text.length}:${(h >>> 0).toString(16)}`;
}

function snapshot(payload: unknown): Snapshot | undefined {
	const root = asRecord(payload);
	if (!root) return undefined;
	const list = [root.messages, root.input, root.contents].find(Array.isArray) as unknown[] | undefined;
	if (!list) return undefined;
	return {
		tools: hash(root.tools),
		system: hash(root.system ?? root.instructions ?? root.system_instruction ?? root.systemInstruction),
		messages: list.map(hash),
		roles: list.map(message => String(asRecord(message)?.role ?? "message")),
	};
}

function difference(before: Snapshot, after: Snapshot): string | undefined {
	if (before.tools !== after.tools) return "the tool list changed";
	if (before.system !== after.system) return "the system prompt changed";
	const settled = before.messages.length - 1;
	for (let i = 0; i < settled; i++) {
		if (i >= after.messages.length) return `history got shorter (message ${i + 1} is gone)`;
		if (before.messages[i] !== after.messages[i]) return `message ${i + 1} (${before.roles[i]}) was edited`;
	}
	return undefined;
}

export class RequestTrace {
	private readonly previous = new Map<string, Snapshot>();
	private requests = 0;
	private changes = 0;
	private last: { request: number; what: string } | undefined;

	observe(sessionKey: string, payload: unknown): void {
		const now = snapshot(payload);
		if (!now) return;
		const before = this.previous.get(sessionKey);
		this.previous.delete(sessionKey);
		this.previous.set(sessionKey, now);
		if (this.previous.size > MAX_SESSIONS) this.previous.delete(this.previous.keys().next().value as string);
		this.requests++;
		const what = before && difference(before, now);
		if (!what) return;
		this.changes++;
		this.last = { request: this.requests, what };
	}

		note(): string | undefined {
		if (this.requests === 0) return undefined;
		if (!this.last) return `Request prefix unchanged for all ${this.requests} requests`;
		return `Request prefix changed ${this.changes} time${this.changes === 1 ? "" : "s"} in ${this.requests} requests; last on request ${this.last.request}: ${this.last.what}`;
	}
}

const SHARED = Symbol.for("pi-goal-x.requestTrace");

export function sharedRequestTrace(): RequestTrace {
	const holder = globalThis as unknown as Record<symbol, RequestTrace | undefined>;
	return holder[SHARED] ??= new RequestTrace();
}
