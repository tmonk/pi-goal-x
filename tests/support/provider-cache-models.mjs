/**
 * Models of how the big providers cache a prompt, and builders for the payload each one gets,
 * so tests can check the cache numbers Pi would see without calling a real API.
 *
 * Two kinds of caching:
 * - Explicit breakpoints (Anthropic cache_control, Bedrock cachePoint, OpenRouter passing
 *   cache_control to Anthropic models): AnthropicCacheModel in mock-anthropic-cache.mjs.
 * - Automatic prefix caching (OpenAI, Gemini implicit, DeepSeek, xAI, OpenRouter for other models):
 *   PrefixCacheModel below. The longest prefix shared with a recent prompt is read, rounded down
 *   to the provider's step, if it reaches the provider's minimum.
 *
 * The numbers follow what each provider documents; where a provider documents nothing, the value
 * is an assumption and says so. Token counts are an estimate (four characters per token), the
 * same for every request, so a difference between two requests is a real difference in the prompt.
 */
import crypto from 'node:crypto';
import { AnthropicCacheModel } from './mock-anthropic-cache.mjs';

export { AnthropicCacheModel };

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** How many characters two strings share from the start. Whole chunks are compared natively, then the rest one by one. */
function sharedLength(a, b) {
	const limit = Math.min(a.length, b.length);
	const chunk = 2048;
	let i = 0;
	while (i + chunk <= limit && a.startsWith(b.slice(i, i + chunk), i)) i += chunk;
	while (i < limit && a.charCodeAt(i) === b.charCodeAt(i)) i++;
	return i;
}

export class PrefixCacheModel {
	/**
	 * @param {object} options
	 * @param {string} options.name
	 * @param {number} options.minTokens  shortest prefix that can be read
	 * @param {number} options.increment  a read is rounded down to minTokens plus a whole number of these
	 * @param {number} options.ttlMs      how long an unused entry lives; a hit renews it
	 * @param {boolean} [options.keyed]   entries are only shared between requests with the same cache key
	 */
	constructor({ name, minTokens, increment, ttlMs, keyed = false, now = () => Date.now(), charsPerToken = 4, maxEntries = 64 }) {
		Object.assign(this, { name, minTokens, increment, ttlMs, keyed, now, charsPerToken, maxEntries });
		this.entries = [];
		this.requests = [];
	}

	/** `atoms` is the prompt in order, one string per block of content; `key` is the cache key the request carries. */
	process({ key = '', atoms }) {
		const now = this.now();
		this.entries = this.entries.filter(entry => entry.expires > now);
		const text = atoms.join('\n');
		const total = Math.ceil(text.length / this.charsPerToken);
		let best = 0;
		let bestEntry;
		for (const entry of this.entries) {
			if (this.keyed && entry.key !== key) continue;
			const shared = sharedLength(entry.text, text);
			if (shared > best) { best = shared; bestEntry = entry; }
		}
		const matched = Math.min(Math.floor(best / this.charsPerToken), total);
		const read = matched < this.minTokens ? 0 : this.minTokens + this.increment * Math.floor((matched - this.minTokens) / this.increment);
		if (bestEntry) bestEntry.expires = now + this.ttlMs;
		if (total >= this.minTokens) {
			// An entry that is a prefix of this prompt is the same cache line, longer.
			const index = this.entries.findIndex(entry => (!this.keyed || entry.key === key) && text.startsWith(entry.text));
			const entry = { key, text, expires: now + this.ttlMs };
			if (index >= 0) this.entries[index] = entry; else this.entries.push(entry);
			if (this.entries.length > this.maxEntries) this.entries.shift();
		}
		const usage = { prompt_tokens: total, cached_tokens: read, uncached_tokens: total - read };
		const record = { usage, total, read, matched, at: now };
		this.requests.push(record);
		return { usage, record };
	}
}

/** The providers, with the rules each documents. */
export const PROVIDERS = {
	anthropic: { api: 'anthropic-messages', explicit: true, ttlMs: 5 * MINUTE, make: opts => new AnthropicCacheModel(opts) },
	bedrock: { api: 'bedrock-converse', explicit: true, ttlMs: 5 * MINUTE, make: opts => new AnthropicCacheModel(opts) },
	// OpenRouter in front of an Anthropic model passes cache_control through.
	'openrouter-anthropic': { api: 'openai-completions', explicit: true, ttlMs: 5 * MINUTE, make: opts => new AnthropicCacheModel(opts) },
	// OpenAI: prompts of 1024 tokens or more, read in steps of 128, cleared after 5-10 minutes without use. Keyed by prompt_cache_key.
	openai: { api: 'openai-responses', explicit: false, ttlMs: 10 * MINUTE, make: opts => new PrefixCacheModel({ name: 'openai', minTokens: 1024, increment: 128, ttlMs: 10 * MINUTE, keyed: true, ...opts }) },
	'openai-completions': { api: 'openai-completions', explicit: false, ttlMs: 10 * MINUTE, make: opts => new PrefixCacheModel({ name: 'openai-completions', minTokens: 1024, increment: 128, ttlMs: 10 * MINUTE, keyed: true, ...opts }) },
	// Gemini implicit caching: 1024 tokens for Flash models. It documents no step and no lifetime; an hour is assumed.
	google: { api: 'google-generative-ai', explicit: false, ttlMs: HOUR, make: opts => new PrefixCacheModel({ name: 'google', minTokens: 1024, increment: 1, ttlMs: HOUR, ...opts }) },
	// DeepSeek disk cache: whole 64-token units, kept for hours to days (a day is assumed).
	deepseek: { api: 'openai-completions', explicit: false, ttlMs: 24 * HOUR, make: opts => new PrefixCacheModel({ name: 'deepseek', minTokens: 64, increment: 64, ttlMs: 24 * HOUR, ...opts }) },
	// xAI documents automatic prefix caching without a minimum or a step; a small minimum and an hour are assumed.
	xai: { api: 'openai-completions', explicit: false, ttlMs: HOUR, make: opts => new PrefixCacheModel({ name: 'xai', minTokens: 256, increment: 1, ttlMs: HOUR, ...opts }) },
	// OpenRouter in front of an OpenAI-style model with sticky routing: the model's own rules, no key.
	'openrouter-openai': { api: 'openai-completions', explicit: false, ttlMs: 10 * MINUTE, make: opts => new PrefixCacheModel({ name: 'openrouter-openai', minTokens: 1024, increment: 128, ttlMs: 10 * MINUTE, ...opts }) },
};

// ----- Payload builders: what Pi's provider code sends for the same messages. -----

const textOf = content => typeof content === 'string' ? content : (content ?? []).map(block => block.type === 'text' ? block.text : '').join('');
const blocksOf = content => typeof content === 'string' ? (content ? [{ type: 'text', text: content }] : []) : (content ?? []);
const sha = text => crypto.createHash('sha1').update(text).digest('hex').slice(0, 12);

/** Messages as Pi holds them: user, assistant (text and toolCall blocks), toolResult, custom and compactionSummary. */
function eachMessage(messages, handlers) {
	for (const message of messages) {
		if (message.role === 'assistant') handlers.assistant(message);
		else if (message.role === 'toolResult') handlers.toolResult(message);
		else handlers.user(message);
	}
}

export function anthropicPayload({ system, tools, messages, ttl }) {
	const out = [];
	const push = (role, blocks) => {
		if (!blocks.length) return;
		const last = out.at(-1);
		if (last?.role === role) last.content.push(...blocks); else out.push({ role, content: [...blocks] });
	};
	const cacheControl = { type: 'ephemeral', ...(ttl ? { ttl } : {}) };
	const userBlocks = content => blocksOf(content).map(block => block.type === 'image' ? { type: 'image', source: { type: 'base64', media_type: block.mimeType ?? 'image/png', data: block.data } } : { type: 'text', text: block.text });
	eachMessage(messages, {
		user: message => push('user', userBlocks(message.content)),
		assistant: message => push('assistant', blocksOf(message.content).map(block => block.type === 'toolCall' ? { type: 'tool_use', id: block.id, name: block.name, input: block.arguments ?? {} } : { type: 'text', text: block.text })),
		toolResult: message => push('user', [{ type: 'tool_result', tool_use_id: message.toolCallId, content: userBlocks(message.content) }]),
	});
	const last = out.at(-1);
	if (last?.role === 'user') last.content.at(-1).cache_control = cacheControl;
	return {
		model: 'fixture',
		system: [{ type: 'text', text: system, cache_control: cacheControl }],
		tools: tools.map((tool, i) => ({ name: tool.name, description: tool.description, input_schema: tool.parameters, ...(i === tools.length - 1 ? { cache_control: cacheControl } : {}) })),
		messages: out,
	};
}

export function bedrockPayload({ system, tools, messages, ttl }) {
	const out = [];
	const push = (role, blocks) => {
		if (!blocks.length) return;
		const last = out.at(-1);
		if (last?.role === role) last.content.push(...blocks); else out.push({ role, content: [...blocks] });
	};
	const point = { cachePoint: { type: 'default', ...(ttl ? { ttl } : {}) } };
	const userBlocks = content => blocksOf(content).map(block => block.type === 'image' ? { image: { format: 'png', source: { bytes: block.data } } } : { text: block.text });
	eachMessage(messages, {
		user: message => push('user', userBlocks(message.content)),
		assistant: message => push('assistant', blocksOf(message.content).map(block => block.type === 'toolCall' ? { toolUse: { toolUseId: block.id, name: block.name, input: block.arguments ?? {} } } : { text: block.text })),
		toolResult: message => push('user', [{ toolResult: { toolUseId: message.toolCallId, content: userBlocks(message.content) } }]),
	});
	const last = out.at(-1);
	if (last?.role === 'user') last.content.push({ ...point });
	return {
		modelId: 'fixture',
		system: [{ text: system }, { ...point }],
		toolConfig: { tools: tools.map(tool => ({ toolSpec: { name: tool.name, description: tool.description, inputSchema: { json: tool.parameters } } })) },
		messages: out,
	};
}

export function openaiCompletionsPayload({ system, tools, messages, cacheKey, anthropicStyle, ttl }) {
	const cacheControl = { type: 'ephemeral', ...(ttl ? { ttl } : {}) };
	const out = [{ role: 'system', content: anthropicStyle ? [{ type: 'text', text: system, cache_control: cacheControl }] : system }];
	const parts = content => blocksOf(content).map(block => block.type === 'image' ? { type: 'image_url', image_url: { url: `data:${block.mimeType ?? 'image/png'};base64,${block.data}` } } : { type: 'text', text: block.text });
	eachMessage(messages, {
		user: message => { const content = parts(message.content); if (content.length) out.push({ role: 'user', content: anthropicStyle || content.some(part => part.type !== 'text') ? content : textOf(message.content) }); },
		assistant: message => {
			const calls = blocksOf(message.content).filter(block => block.type === 'toolCall').map(block => ({ id: block.id, type: 'function', function: { name: block.name, arguments: JSON.stringify(block.arguments ?? {}) } }));
			out.push({ role: 'assistant', content: textOf(message.content) || null, ...(calls.length ? { tool_calls: calls } : {}) });
		},
		toolResult: message => out.push({ role: 'tool', tool_call_id: message.toolCallId, content: textOf(message.content) }),
	});
	if (anthropicStyle) {
		// Pi marks the last conversation message (user, assistant or tool) that has text.
		for (let i = out.length - 1; i >= 0; i--) {
			const message = out[i];
			if (!['user', 'assistant', 'tool'].includes(message.role)) continue;
			if (typeof message.content === 'string' && message.content.length > 0) { message.content = [{ type: 'text', text: message.content, cache_control: cacheControl }]; break; }
			const part = Array.isArray(message.content) ? message.content.findLast(item => item.type === 'text') : undefined;
			if (part) { part.cache_control = cacheControl; break; }
		}
	}
	return {
		model: 'fixture',
		messages: out,
		tools: tools.map((tool, i) => ({ type: 'function', function: { name: tool.name, description: tool.description, parameters: tool.parameters }, ...(anthropicStyle && i === tools.length - 1 ? { cache_control: cacheControl } : {}) })),
		...(cacheKey ? { prompt_cache_key: cacheKey } : {}),
	};
}

export function openaiResponsesPayload({ system, tools, messages, cacheKey }) {
	const input = [{ role: 'developer', content: system }];
	eachMessage(messages, {
		user: message => { const content = blocksOf(message.content).map(block => block.type === 'image' ? { type: 'input_image', image_url: `data:${block.mimeType ?? 'image/png'};base64,${block.data}` } : { type: 'input_text', text: block.text }); if (content.length) input.push({ role: 'user', content }); },
		assistant: message => {
			const text = textOf(message.content);
			if (text) input.push({ type: 'message', role: 'assistant', content: [{ type: 'output_text', text }] });
			for (const block of blocksOf(message.content)) if (block.type === 'toolCall') input.push({ type: 'function_call', call_id: block.id, name: block.name, arguments: JSON.stringify(block.arguments ?? {}) });
		},
		toolResult: message => input.push({ type: 'function_call_output', call_id: message.toolCallId, output: textOf(message.content) }),
	});
	return { model: 'fixture', input, tools: tools.map(tool => ({ type: 'function', name: tool.name, description: tool.description, parameters: tool.parameters })), ...(cacheKey ? { prompt_cache_key: cacheKey } : {}) };
}

export function googlePayload({ system, tools, messages }) {
	const contents = [];
	const push = (role, parts) => {
		if (!parts.length) return;
		const last = contents.at(-1);
		if (last?.role === role) last.parts.push(...parts); else contents.push({ role, parts: [...parts] });
	};
	const userParts = content => blocksOf(content).map(block => block.type === 'image' ? { inlineData: { mimeType: block.mimeType ?? 'image/png', data: block.data } } : { text: block.text });
	eachMessage(messages, {
		user: message => push('user', userParts(message.content)),
		assistant: message => push('model', blocksOf(message.content).map(block => block.type === 'toolCall' ? { functionCall: { name: block.name, args: block.arguments ?? {} } } : { text: block.text })),
		toolResult: message => push('user', [{ functionResponse: { name: message.toolName ?? 'tool', response: { output: textOf(message.content) } } }]),
	});
	return { systemInstruction: { parts: [{ text: system }] }, contents, tools: [{ functionDeclarations: tools.map(tool => ({ name: tool.name, description: tool.description, parameters: tool.parameters })) }] };
}

// ----- Reading a payload the way the cache sees it. -----

/** The blocks an explicit-breakpoint model sees: tools, then system, then messages, with the breakpoint of each. */
export function explicitBlocks(provider, payload) {
	const blocks = [];
	const add = (part, value, control) => blocks.push({ text: `${part}:${JSON.stringify(value)}`, control });
	if (provider === 'bedrock') {
		for (const tool of payload.toolConfig?.tools ?? []) add('tool', tool);
		const mark = (list, part) => {
			for (const block of list) {
				if (block.cachePoint) { if (blocks.length) blocks.at(-1).control = block.cachePoint.ttl ? { type: 'ephemeral', ttl: block.cachePoint.ttl } : { type: 'ephemeral' }; }
				else add(part, block);
			}
		};
		mark(payload.system ?? [], 'system');
		for (const message of payload.messages) mark(message.content, message.role);
		return blocks.map(block => ({ ...block, tokens: Math.ceil(block.text.length / 4) }));
	}
	if (provider === 'anthropic') return null; // the Anthropic model reads the payload itself
	// OpenRouter in front of Anthropic: the same walk over chat-completions parts.
	for (const tool of payload.tools ?? []) { const { cache_control, ...rest } = tool; add('tool', rest, cache_control); }
	for (const message of payload.messages) {
		const content = typeof message.content === 'string' ? [{ type: 'text', text: message.content }] : message.content ?? [];
		for (const block of content) { const { cache_control, ...rest } = block; add(message.role, rest, cache_control); }
		if (message.tool_calls) for (const call of message.tool_calls) add(message.role, call);
		if (message.role === 'tool' || (message.content === null && !message.tool_calls)) add(message.role, message.tool_call_id ?? null);
	}
	return blocks.map(block => ({ ...block, tokens: Math.ceil(block.text.length / 4) }));
}

/** Feed one payload to an explicit-breakpoint model. */
export function processExplicit(provider, model, payload) {
	if (provider === 'anthropic') return model.process(payload);
	return model.processBlocks(explicitBlocks(provider, payload));
}

/** The prompt of an automatic-prefix provider as an ordered list of strings. */
export function atomsOf(api, payload) {
	const atoms = [];
	if (api === 'google-generative-ai') {
		atoms.push(`tools|${JSON.stringify(payload.tools)}`, `system|${JSON.stringify(payload.systemInstruction)}`);
		for (const content of payload.contents) for (const part of content.parts) atoms.push(`${content.role}|${JSON.stringify(part)}`);
	} else if (api === 'openai-responses') {
		atoms.push(`tools|${JSON.stringify(payload.tools)}`);
		for (const item of payload.input) atoms.push(JSON.stringify(item));
	} else {
		atoms.push(`tools|${JSON.stringify(payload.tools)}`);
		for (const message of payload.messages) atoms.push(JSON.stringify(message));
	}
	return atoms;
}

export const hashOf = sha;
