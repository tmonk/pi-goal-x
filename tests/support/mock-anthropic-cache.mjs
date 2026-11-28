/**
 * A model of Anthropic's prompt cache, for tests that need cache numbers without a real API key.
 *
 * It follows the documented rules:
 * - the prompt is tools, then system, then messages, split into blocks;
 * - each block carrying cache_control is a breakpoint, and at most four are allowed;
 * - a breakpoint caches the whole prefix up to and including its block, and only if that
 *   prefix is at least minTokens long;
 * - a request reads the longest cached prefix found at a breakpoint or up to `lookback` blocks
 *   before one (20 in the real service), so a prefix written by an earlier request is found
 *   only when the new request has a breakpoint close enough after it;
 * - an entry lives 5 minutes (or 1 hour with ttl "1h") and every hit renews it;
 * - cache_control itself is not part of what is matched, but any change to the text, the tools,
 *   the system prompt or an earlier block is.
 *
 * Reported like the API does: cache_read_input_tokens for what was read, cache_creation_input_tokens
 * for what was written beyond it, input_tokens for what follows the last breakpoint.
 * Token counts are an estimate (four characters per token) and the same for every request,
 * so differences between requests are real differences in the prompt.
 */
import crypto from 'node:crypto';
import http from 'node:http';

const FIVE_MINUTES = 5 * 60_000;
const ONE_HOUR = 60 * 60_000;

const withoutCacheControl = block => { const copy = { ...block }; delete copy.cache_control; return copy; };
const tokensOf = text => Math.ceil(text.length / 4);

/** The prompt as the blocks the cache sees, each with its text, token estimate and breakpoint. */
export function blocksOf(body) {
	const blocks = [];
	for (const tool of body.tools ?? []) blocks.push({ part: 'tool', block: tool });
	const system = typeof body.system === 'string' ? [{ type: 'text', text: body.system }] : body.system ?? [];
	for (const block of system) blocks.push({ part: 'system', block });
	for (const message of body.messages ?? []) {
		const content = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content ?? [];
		for (const block of content) blocks.push({ part: message.role, block });
	}
	return blocks.map(({ part, block }) => {
		const text = `${part}:${JSON.stringify(withoutCacheControl(block))}`;
		return { text, tokens: tokensOf(text), control: block.cache_control };
	});
}

export class AnthropicCacheModel {
	constructor({ minTokens = 1024, lookback = 20, maxBreakpoints = 4, now = () => Date.now() } = {}) {
		this.minTokens = minTokens;
		this.lookback = lookback;
		this.maxBreakpoints = maxBreakpoints;
		this.now = now;
		/** prefix hash -> { tokens, expires } */
		this.entries = new Map();
		this.requests = [];
	}

	/** Returns the usage numbers for one request, or { error } when the request is not allowed. */
	process(body) {
		return this.processBlocks(blocksOf(body));
	}

	/** The same, for a prompt already split into blocks ({ text, tokens, control }), as other providers' payloads are. */
	processBlocks(blocks) {
		const breakpoints = blocks.flatMap((block, index) => block.control ? [index] : []);
		if (breakpoints.length > this.maxBreakpoints) return { error: `A maximum of ${this.maxBreakpoints} blocks with cache_control may be provided. Found ${breakpoints.length}.` };

		const hashes = [];
		const running = crypto.createHash('sha1');
		const prefixTokens = [];
		let total = 0;
		for (const block of blocks) {
			running.update(`${block.text}\n`);
			hashes.push(running.copy().digest('hex'));
			total += block.tokens;
			prefixTokens.push(total);
		}

		const now = this.now();
		let hit = -1;
		for (const breakpoint of breakpoints) {
			for (let position = breakpoint; position > breakpoint - this.lookback && position >= 0; position--) {
				const entry = this.entries.get(hashes[position]);
				if (entry && entry.expires > now && position > hit) hit = position;
			}
		}
		const read = hit >= 0 ? prefixTokens[hit] : 0;

		let written = 0;
		for (const breakpoint of breakpoints) {
			if (prefixTokens[breakpoint] < this.minTokens) continue;
			const ttl = blocks[breakpoint].control?.ttl === '1h' ? ONE_HOUR : FIVE_MINUTES;
			const entry = this.entries.get(hashes[breakpoint]);
			if (!entry || entry.expires <= now) written = Math.max(written, prefixTokens[breakpoint]);
			this.entries.set(hashes[breakpoint], { tokens: prefixTokens[breakpoint], expires: Math.max(entry?.expires ?? 0, now + ttl) });
		}
		// A hit renews the entry it found.
		if (hit >= 0) { const entry = this.entries.get(hashes[hit]); if (entry) entry.expires = Math.max(entry.expires, now + FIVE_MINUTES); }

		const lastBreakpoint = breakpoints.length ? prefixTokens[breakpoints.at(-1)] : 0;
		const cacheable = lastBreakpoint >= this.minTokens ? lastBreakpoint : 0;
		const creation = Math.max(0, Math.max(cacheable, read) - read);
		const usage = {
			input_tokens: total - Math.max(cacheable, read),
			cache_creation_input_tokens: creation,
			cache_read_input_tokens: read,
			cache_creation: { ephemeral_5m_input_tokens: creation, ephemeral_1h_input_tokens: 0 },
		};
		const record = { usage, total, blocks: blocks.length, breakpoints, hitBlock: hit, blockTokens: blocks.map(block => block.tokens), at: now, written };
		this.requests.push(record);
		return { usage, record };
	}
}

/**
 * A local HTTP server speaking enough of the Messages API for Pi: it applies the cache model to each
 * request and calls `reply(body, send)` to produce the response. `send` has start/block/finish helpers.
 */
export async function startMockAnthropic({ model = new AnthropicCacheModel(), onRequest } = {}) {
	const server = http.createServer(async (req, res) => {
		let text = '';
		for await (const chunk of req) text += chunk;
		const body = JSON.parse(text);
		const result = model.process(body);
		if (result.error) {
			res.writeHead(400, { 'content-type': 'application/json' });
			res.end(JSON.stringify({ type: 'error', error: { type: 'invalid_request_error', message: result.error } }));
			return;
		}
		const decision = (await onRequest?.(body, result.record)) ?? {};
		if (decision.fail) { res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'fixture failure' } })); return; }
		res.writeHead(200, { 'content-type': 'text/event-stream' });
		const event = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
		event('message_start', { message: { id: `msg_${model.requests.length}`, type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, usage: { ...result.usage, output_tokens: 1 } } });
		let index = 0;
		if (decision.thinking) {
			event('content_block_start', { index, content_block: { type: 'thinking', thinking: '', signature: '' } });
			event('content_block_delta', { index, delta: { type: 'thinking_delta', thinking: decision.thinking } });
			event('content_block_delta', { index, delta: { type: 'signature_delta', signature: `sig${model.requests.length}` } });
			event('content_block_stop', { index: index++ });
		}
		if (decision.toolCall) {
			event('content_block_start', { index, content_block: { type: 'tool_use', id: `toolu_${model.requests.length}`, name: decision.toolCall[0], input: {} } });
			event('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: JSON.stringify(decision.toolCall[1]) } });
			event('content_block_stop', { index });
			event('message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 10 } });
		} else {
			event('content_block_start', { index, content_block: { type: 'text', text: '' } });
			event('content_block_delta', { index, delta: { type: 'text_delta', text: decision.text ?? `Step ${model.requests.length} done.` } });
			event('content_block_stop', { index });
			event('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 10 } });
		}
		event('message_stop', {});
		res.end();
	});
	await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
	return { server, model, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise(resolve => server.close(resolve)) };
}
