/**
 * A random walk through a real SDK session: goals, pauses, tasks, tool loops,
 * steering, aborts, provider errors, model switches, compaction, tree moves and
 * restarts, against a local fake provider. Every request must start with the
 * one before it, except after the few things that rewrite the history on purpose.
 *
 * Usage: node prefix-fuzz-sdk-worker.mjs <seed | from-to | a,b,c> [steps]
 * Several seeds run one after another in this process, so the start-up cost is paid once. The last line is the
 * result (a list when there are several seeds).
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import zlib from 'node:zlib';
import { attachCodexWebSocket } from './codex-ws-server.mjs';
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import goalExtension from './eager-goal-extension.ts';
import { settleIdle, trackShortTimers, until } from './settle.mjs';
import { invalidateGoalSettingsCache } from '../../extensions/settings/files.ts';
import { sharedLiveRetention } from '../../extensions/goal-live-retention.ts';
import { startMockAnthropic, blocksOf } from './mock-anthropic-cache.mjs';
import { PROVIDERS, atomsOf } from './provider-cache-models.mjs';

const API = process.env.API ?? 'openai';
// Pi's Codex provider, over SSE ('codex') or over its WebSocket with continuation ids ('codex-ws').
const CODEX = API === 'codex' || API === 'codex-ws';
const WS = API === 'codex-ws';
// Pi's Codex provider reads the account id from the API key.
const CODEX_KEY = ['e30', Buffer.from(JSON.stringify({ 'https://api.openai.com/auth': { chatgpt_account_id: 'fixture-account' } })).toString('base64url'), 'sig'].join('.');

const shortTimers = trackShortTimers();

/** One random walk, start to finish, in this process. Failures throw with the seed and the operations so far. */
async function walk(seed, steps) {
	delete globalThis[Symbol.for('pi-goal-x.liveRetention')];
	let a = seed >>> 0;
	const rand = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
	const pick = items => items[Math.floor(rand() * items.length)];

	const cwd = fs.mkdtempSync(path.join(fs.existsSync('/dev/shm') ? '/dev/shm' : os.tmpdir(), 'prefix-fuzz-'));
	fs.mkdirSync(path.join(cwd, '.pi'));
	fs.writeFileSync(path.join(cwd, 'sample.txt'), 'hello');
	let auditorOn = false;
	const writeSettings = extra => { invalidateGoalSettingsCache(); fs.writeFileSync(path.join(cwd, '.pi', 'pi-goal-x-settings.json'), JSON.stringify({ maxAutonomousRuns: 6, disabled: !auditorOn, ...extra })); };
	writeSettings({});
	process.env.PI_GOAL_GLOBAL_SETTINGS_FILE = path.join(cwd, 'absent-global');

	let core, session, compacting = false, stamp = 0;
	const requests = [];
	const queue = [];
	const behavior = { failNext: 0, hold: null };
	// Hold the answer to the next request until the test lets go, so a request can be steered or aborted while it is in flight.
	const holdNext = () => { let release; behavior.hold = new Promise(resolve => { release = resolve; }); return release; };
	// Automatic-prefix providers: openai (also xAI and OpenRouter shaped), deepseek and google. Each answers with the
	// cache numbers its cache model computes for the prompt it was sent.
	const AUTOMATIC = { openai: 'openai-completions', xai: 'xai', deepseek: 'deepseek', google: 'google' };
	const autoModel = AUTOMATIC[API] ? PROVIDERS[AUTOMATIC[API]].make({}) : undefined;
	const autoApi = API === 'google' ? 'google-generative-ai' : 'openai-completions';
	const cacheUsage = parsed => {
		if (!autoModel) return { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 };
		const { record } = autoModel.process({ key: parsed.prompt_cache_key ?? '', atoms: atomsOf(autoApi, parsed) });
		requests.at(-1).auto = record; // a request the server rejects never reaches the model, so match by request, not by position
		return { prompt_tokens: record.total, completion_tokens: 10, total_tokens: record.total + 10, ...(API === 'deepseek' ? { prompt_cache_hit_tokens: record.read, prompt_cache_miss_tokens: record.total - record.read } : { prompt_tokens_details: { cached_tokens: record.read } }) };
	};
	// The completion auditor is its own session. This one is scripted: it reads, lists and runs a command, one step per
	// request, and then gives a verdict, so every audit is a multi-step tool loop. No model is called.
	const isAudit = parsed => JSON.stringify(parsed).includes('You are the independent completion auditor');
	let audits = 0;
	const nextReply = (parsed, n) => {
		if (!isAudit(parsed)) return { call: queue.shift(), text: `Step ${n} done.` };
		const steps = (JSON.stringify(parsed).match(/function_call_output|"role":"tool"|"tool_result"|functionResponse/g) ?? []).length;
		if (steps === 0) audits++;
		const script = [['read', { path: 'sample.txt' }], ['ls', { path: '.' }], ['bash', { command: 'echo audited' }]];
		if (steps < script.length) return { call: script[steps], text: '' };
		return { call: undefined, text: `Checked the files. ${(audits + seed) % 2 === 0 ? 'The goal is satisfied. <approved/>' : 'Evidence is missing. <disapproved/>'}` };
	};
	// The Codex provider (openai-codex-responses) over SSE: the same request body it sends over its WebSocket.
	const codexEvents = (call, n, text) => {
		const response = { id: `resp_${n}`, status: 'completed', usage: { input_tokens: 100, output_tokens: 10, total_tokens: 110, input_tokens_details: { cached_tokens: 0 } } };
		if (call) {
			const item = { type: 'function_call', id: `fc_${n}`, call_id: `call_${n}`, name: call[0], arguments: JSON.stringify(call[1]), status: 'completed' };
			return [{ type: 'response.created', response: { ...response, status: 'in_progress' } }, { type: 'response.output_item.added', output_index: 0, item: { ...item, arguments: '' } },
				{ type: 'response.function_call_arguments.delta', output_index: 0, item_id: item.id, delta: item.arguments }, { type: 'response.function_call_arguments.done', output_index: 0, item_id: item.id, arguments: item.arguments },
				{ type: 'response.output_item.done', output_index: 0, item }, { type: 'response.completed', response: { ...response, output: [item] } }];
		}
		const item = { type: 'message', id: `msg_${n}`, role: 'assistant', status: 'completed', content: [{ type: 'output_text', text, annotations: [] }] };
		return [{ type: 'response.created', response: { ...response, status: 'in_progress' } }, { type: 'response.output_item.added', output_index: 0, item: { ...item, status: 'in_progress', content: [] } },
			{ type: 'response.content_part.added', output_index: 0, item_id: item.id, content_index: 0, part: { type: 'output_text', text: '', annotations: [] } },
			{ type: 'response.output_text.delta', output_index: 0, item_id: item.id, content_index: 0, delta: text }, { type: 'response.output_item.done', output_index: 0, item },
			{ type: 'response.completed', response: { ...response, output: [item] } }];
	};
	// How often the goal blocks were dropped so far, and why the last time. After twelve policy changes the extension drops them
	// once on purpose (a size limit), which moves the prefix; the checks below allow that and nothing else.
	const resetsNow = () => { const { count, last } = sharedLiveRetention().restartInfo(); return { count, last }; };
	const openaiServer = http.createServer(async (req, res) => {
		const chunks = []; for await (const chunk of req) chunks.push(chunk);
		// Pi's Codex provider compresses what it sends.
		const raw = Buffer.concat(chunks);
		if (!raw.length) { res.writeHead(404); res.end(); return; }
		const parsed = JSON.parse((req.headers['content-encoding'] === 'zstd' ? zlib.zstdDecompressSync(raw) : raw).toString());
		requests.push({ ...parsed, compaction: compacting, resets: resetsNow(), tags: [...pendingTags] });
		pendingTags.clear();
		if (behavior.hold) { const gate = behavior.hold; behavior.hold = null; await gate; }
		if (behavior.failNext) { behavior.failNext--; res.writeHead(500, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: { message: 'fixture failure' } })); return; }
		const { call, text } = nextReply(parsed, requests.length);
		if (CODEX) {
			res.writeHead(200, { 'content-type': 'text/event-stream' });
			for (const event of codexEvents(call, requests.length, text)) res.write(`data: ${JSON.stringify(event)}\n\n`);
			res.end();
			return;
		}
		const usage = cacheUsage(parsed);
		res.writeHead(200, { 'content-type': 'text/event-stream' });
		if (API === 'google') {
			const part = call ? { functionCall: { name: call[0], args: call[1] } } : { text };
			res.write(`data: ${JSON.stringify({ candidates: [{ content: { role: 'model', parts: [part] }, finishReason: 'STOP' }], usageMetadata: { promptTokenCount: usage.prompt_tokens, cachedContentTokenCount: usage.prompt_tokens_details.cached_tokens, candidatesTokenCount: 10, totalTokenCount: usage.prompt_tokens + 10 } })}\r\n\r\n`);
			res.end();
			return;
		}
		const emit = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({ id: 'f', object: 'chat.completion.chunk', created: 1, model: parsed.model, choices: [{ index: 0, delta, finish_reason }], ...(finish_reason ? { usage } : {}) })}\n\n`);
		if (call) { emit({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: { name: call[0], arguments: JSON.stringify(call[1]) } }] }); emit({}, 'tool_calls'); }
		else { emit({ role: 'assistant', content: text }); emit({}, 'stop'); }
		res.end('data: [DONE]\n\n');
	});
	let server, baseUrl;
	if (API === 'anthropic') {
		// The mock applies Anthropic's cache rules and reports the cache numbers back in usage.
		const mock = await startMockAnthropic({ onRequest: async (parsed) => {
			requests.push({ ...parsed, compaction: compacting, resets: resetsNow(), tags: [...pendingTags] });
			pendingTags.clear();
			if (behavior.hold) { const gate = behavior.hold; behavior.hold = null; await gate; }
			if (behavior.failNext) { behavior.failNext--; return { fail: true }; }
			const { call, text } = nextReply(parsed, requests.length);
			return call ? { toolCall: call } : { text };
		} });
		server = mock.server; baseUrl = mock.url;
		var cacheModel = mock.model;
	} else {
		server = openaiServer;
		await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
		baseUrl = `http://127.0.0.1:${server.address().port}${API === 'google' ? '/v1beta' : '/v1'}`;
	}

	// Pi's Codex provider over its WebSocket: the first request on a connection carries the whole input, and the ones
	// after it only the new items with a previous_response_id, while each request starts with the one before plus its reply.
	// The server rebuilds the whole input so the checks below read it like any other request.
	if (API === 'codex-ws') {
		attachCodexWebSocket(server, async (conn, body) => {
			const { type: _type, ...rest } = body;
			const st = conn.state;
			if (rest.previous_response_id && rest.previous_response_id !== st.lastId) {
				conn.send({ type: 'error', status: 400, error: { code: 'previous_response_not_found', message: `Previous response with id '${rest.previous_response_id}' not found.` } });
				return;
			}
			const full = rest.previous_response_id ? [...st.full, ...st.items, ...(rest.input ?? [])] : (rest.input ?? []);
			st.count = (st.count ?? 0) + 1;
			requests.push({ ...rest, input: full, previous: rest.previous_response_id ?? null, wireItems: (rest.input ?? []).length, conn: conn.id, onConn: st.count, compaction: compacting, resets: resetsNow(), tags: [...pendingTags] });
			pendingTags.clear();
			if (behavior.hold) { const gate = behavior.hold; behavior.hold = null; await gate; }
			if (behavior.failNext) { behavior.failNext--; conn.send({ type: 'error', status: 500, error: { code: 'server_error', message: 'fixture failure' } }); return; }
			const n = requests.length;
			const { call, text } = nextReply({ ...rest, input: full }, n);
			const events = codexEvents(call, n, text);
			for (const event of events) conn.send(event);
			st.lastId = `resp_${n}`; st.full = full; st.items = events.at(-1).response.output;
		});
	}

	/** Why the next request may legitimately not start with the one before. */
	const pendingTags = new Set();

	let manager = SessionManager.create(cwd, path.join(cwd, 'sessions'));
	const runtime = await ModelRuntime.create({ authPath: path.join(cwd, 'auth'), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
	const model = id => ({ id, name: id, reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200000, maxTokens: 512 });
	runtime.registerProvider('fixture', { baseUrl, api: API === 'anthropic' ? 'anthropic-messages' : API === 'google' ? 'google-generative-ai' : CODEX ? 'openai-codex-responses' : 'openai-completions', apiKey: CODEX ? CODEX_KEY : 'fixture', models: [model('fixture'), model('fixture2')] });

	async function openSession(sessionManager, modelId = 'fixture') {
		const loader = new DefaultResourceLoader({ cwd, agentDir: cwd, noExtensions: true, noSkills: true, noThemes: true, noPromptTemplates: true, noContextFiles: true, extensionFactories: [pi => {
			// Another extension that adds a note to the newest message on every request, on some seeds.
			if (seed % 3 === 0) pi.on('context', e => {
				const m = e.messages.at(-1);
				const blocks = typeof m?.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m?.content) ? m.content : null;
				if (!blocks || blocks.at(-1)?.type !== 'text') return;
				return { messages: [...e.messages.slice(0, -1), { ...m, content: [...blocks.slice(0, -1), { ...blocks.at(-1), text: `${blocks.at(-1).text} [stamp ${stamp++}]` }] }] };
			});
			goalExtension(pi); core = pi._goalCore;
		}] });
		await loader.reload();
		({ session } = await createAgentSession({ cwd, agentDir: cwd, modelRuntime: runtime, model: runtime.getModel('fixture', modelId), resourceLoader: loader, sessionManager, settingsManager: SettingsManager.inMemory({ ...(WS ? {} : { transport: 'sse' }), retry: { enabled: false }, compaction: { enabled: false, keepRecentTokens: 1, reserveTokens: 512 } }) }));
		await session.bindExtensions({});
	}
	await openSession(manager);

	const ctx = () => session.extensionRunner.createContext();
	const quiet = () => settleIdle(() => session, requests, shortTimers);
	const log = [];
	const read = ['read', { path: 'sample.txt' }];
	const actions = ['prompt', 'prompt', 'prompt', 'goal', 'goal', 'pause', 'resume', 'tasks', 'complete', 'steer', 'abort', 'error', 'model', 'compact', 'tree', 'restart', 'settings', 'budget', 'unbudget', 'stall', 'auditor'];

	for (let step = 0; step < steps; step++) {
		const action = pick(actions);
		log.push(`${step}:${action}`);
		try {
			switch (action) {
				case 'prompt': { if (rand() < 0.6) queue.push(read); await session.prompt(`question ${step}`); break; }
				case 'goal': core.lifecycle.create({ objective: `Goal number ${step}.`, autoContinue: rand() < 0.5, sisyphus: false }, ctx()); break;
				case 'pause': core.lifecycle.pause(ctx()); break;
				case 'resume': core.scheduler.resume(ctx()); break;
				case 'tasks': {
					if (!core.state.goal) break;
					core.goalService.apply(ctx(), { mutate: g => ({ ...g, taskList: { tasks: [{ id: 'a', title: 'Task A', status: 'pending' }, { id: 'b', title: 'Task B', status: 'pending' }], blockCompletion: false, proposedAt: new Date().toISOString() } }) });
					queue.push(['update_goal_task', { task_id: 'a', status: 'complete', evidence: 'ok' }], read);
					await session.prompt(`work on tasks ${step}`);
					break;
				}
				case 'complete': if (core.state.goal) { queue.push(['update_goal', { status: 'complete', completion_summary: 'done' }]); await session.prompt(`finish ${step}`); } break;
				case 'steer': {
					const release = holdNext(), before = requests.length; queue.push(read);
					const running = session.prompt(`long ${step}`);
					await until(() => requests.length > before);
					await session.steer(`also this ${step}`).catch(() => {});
					release();
					await running;
					break;
				}
				case 'abort': {
					const release = holdNext(), before = requests.length;
					const running = session.prompt(`to be aborted ${step}`);
					await until(() => requests.length > before);
					await session.abort();
					release();
					await running.catch(() => {});
					pendingTags.add('abort');
					break;
				}
				case 'error': behavior.failNext = 1; await session.prompt(`this one fails ${step}`).catch(() => {}); pendingTags.add('error'); break;
				case 'model': {
					const next = session.model?.id === 'fixture' ? 'fixture2' : 'fixture';
					await session.setModel(runtime.getModel('fixture', next));
					pendingTags.add('model');
					break;
				}
				case 'compact': {
					if (session.messages.length < 4) break;
					manager.appendMessage({ role: 'user', content: [{ type: 'text', text: 'Keep the latest state.' }], timestamp: Date.now() });
					compacting = true;
					try { await session.compact('Summarize the fixture state.'); } finally { compacting = false; }
					pendingTags.add('compact');
					break;
				}
				case 'tree': {
					const entries = manager.getBranch().filter(e => e.type === 'message' && e.message.role === 'user');
					if (entries.length < 2) break;
					compacting = true;
					try { await session.navigateTree(pick(entries.slice(0, -1)).id, { summarize: false }); } finally { compacting = false; }
					pendingTags.add('tree');
					break;
				}
				case 'restart': {
					await session.dispose?.();
					delete globalThis[Symbol.for('pi-goal-x.liveRetention')];
					manager = SessionManager.open(manager.getSessionFile());
					await openSession(manager, session.model?.id ?? 'fixture');
					pendingTags.add('restart');
					break;
				}
				// The token budget runs out (the one-time wrap-up follows), and is raised again.
				case 'budget': if (core.state.goal) { core.focus.updateFocused({ ...core.state.goal, tokenBudget: 1 }, ctx()); await session.prompt(`spend the budget ${step}`); await session.prompt(`wrap up ${step}`); } break;
				case 'unbudget': if (core.state.goal) core.focus.updateFocused({ ...core.state.goal, tokenBudget: undefined, ...(core.state.goal.status === 'budget_limited' ? { status: 'active' } : {}) }, ctx()); break;
				// The goal has gone quiet (the stall note is request-only text).
				case 'stall': writeSettings({ stallTimeoutMinutes: 1 }); core.watch.lastActivityAt = 0; await session.prompt(`still here ${step}`); writeSettings({}); break;
				// Completion audits run in their own sessions, and the goal session carries on after them.
				case 'auditor': auditorOn = !auditorOn; writeSettings({}); break;
				case 'settings': writeSettings({ maxAutonomousRuns: 3 + Math.floor(rand() * 10) }); break;
			}
		} catch (error) {
			if (!/Wait for|aborted|fixture failure|cancel/i.test(String(error))) throw new Error(`seed ${seed} step ${step} (${action}): ${error?.stack ?? error}\n${log.join(' ')}`, { cause: error });
		}
		await quiet();
	}
	await quiet();

	// Every request must start with the one before it, except after the few things that rewrite the history.
	const REWRITES = new Set(['compact', 'tree', 'model']);
	// What may end a WebSocket continuation: the history was rewritten, or the connection was dropped.
	const WS_BREAKS = new Set(['compact', 'tree', 'model', 'abort', 'error']);
	const strip = value => JSON.parse(JSON.stringify(value, (key, v) => key === 'cache_control' ? undefined : v));
	const googleView = r => { const atoms = atomsOf('google-generative-ai', r); return { tools: atoms[0], system: atoms[1], msgs: atoms.slice(2) }; };
	const view = r => CODEX
		? { tools: JSON.stringify(r.tools), system: String(r.instructions ?? ''), // The server rebuilds earlier replies from its own events, which carry ids and statuses the client does not resend.
		msgs: (r.input ?? []).map(item => JSON.stringify(item, (key, value) => key === 'id' || key === 'status' ? undefined : value)) }
		: API === 'google' ? googleView(r) : API === 'anthropic'
		? { tools: JSON.stringify(strip(r.tools)), system: JSON.stringify(strip(r.system)), msgs: r.messages.map(m => JSON.stringify(strip(m))) }
		: { tools: JSON.stringify(r.tools), system: JSON.stringify(r.messages.filter(m => m.role === 'system')), msgs: r.messages.filter(m => m.role !== 'system').map(m => JSON.stringify(m)) };
	let sizeResets = 0, prevResets, prevAudit, auditChecked = 0, continued = 0, full = 0, prev, breaks = 0, checked = 0, lost = 0, lostWorst = 0, lostRequests = 0;
	const usages = API === 'anthropic' ? cacheModel.requests : [];
	let autoChecked = 0;
	for (const [i, r] of requests.entries()) {
		const sizeReset = prevResets !== undefined && r.resets.count > prevResets.count && /size limit/.test(r.resets.last ?? '');
		prevResets = r.resets;
		if (sizeReset) sizeResets++;
		if (r.compaction) continue;
		// Over the WebSocket every request after the first on a connection must continue from the one before it. Pi checks
		// that the request starts with the whole request before plus its reply; if it does not, it sends everything again.
		// (On seeds divisible by 3 another extension stamps the newest message on every request, which ends a continuation by itself.)
		if (WS && seed % 3 !== 0 && !r.compaction && !sizeReset && r.onConn > 1 && !r.tags.some(tag => WS_BREAKS.has(tag))) {
			assert.ok(r.previous, `seed ${seed} request ${i + 1} (tags ${r.tags.join(',') || 'none'}): sent the whole conversation again on a connection that was already open (${r.wireItems} items)\n${log.join(' ')}`);
		}
		if (WS && r.previous) continued++; else if (WS) full++;
		// A completion audit is its own session with its own prompt. Its tool loop keeps the request before it.
		if (isAudit(r)) {
			const v = view(r);
			if (prevAudit && v.msgs[0] === prevAudit.msgs[0] && v.msgs.length > prevAudit.msgs.length) {
				let shared = 0;
				while (shared < prevAudit.msgs.length && prevAudit.msgs[shared] === v.msgs[shared]) shared++;
				assert.ok(shared >= prevAudit.msgs.length - (CODEX ? 0 : 1), `seed ${seed} request ${i + 1}: an audit request does not keep the one before it (${shared} of ${prevAudit.msgs.length} messages)\n${log.join(' ')}`);
				auditChecked++;
			}
			prevAudit = v;
			continue;
		}
		const v = view(r);
		if (prev) {
			let shared = 0;
			while (shared < Math.min(prev.msgs.length, v.msgs.length) && prev.msgs[shared] === v.msgs[shared]) shared++;
			const allowed = sizeReset || r.tags.some(tag => REWRITES.has(tag));
			const where = `seed ${seed} request ${i + 1} (tags ${r.tags.join(',') || 'none'})`;
			if (!allowed) {
				assert.equal(v.tools, prev.tools, `${where}: the tool list changed\n${log.join(' ')}`);
				if (!r.tags.includes('model')) assert.equal(v.system, prev.system, `${where}: the system prompt changed\n${log.join(' ')}`);
				// With another extension stamping the newest message, that message differs from where it changes.
				const stamped = seed % 3 === 0 ? prev.msgs.findLastIndex(text => text.includes('[stamp ')) : -1;
				// Pi's Codex provider continues over a WebSocket only while a request starts with the whole request before it,
				// so nothing may end a request that the next one drops. Every other API reads by prefix and may.
				const needed = stamped >= 0 ? stamped : CODEX ? prev.msgs.length : prev.msgs.length - 1;
				assert.ok(shared >= needed, `${where} stopped matching the request before at message ${shared} of ${prev.msgs.length}: ${prev.msgs[shared]?.slice(0, 160)}\n${log.join(' ')}`);
				checked++;
				if (autoModel && r.auto && requests[i - 1].auto) {
					// What the request before sent, up to the messages this one must still share, is read back in whole steps.
					const prefix = [v.tools, v.system, ...prev.msgs.slice(0, needed)].join('\n');
					const tokens = Math.floor(prefix.length / autoModel.charsPerToken);
					const expected = tokens < autoModel.minTokens ? 0 : autoModel.minTokens + autoModel.increment * Math.floor((tokens - autoModel.minTokens) / autoModel.increment);
					assert.ok(r.auto.read >= expected, `${where}: the cache read ${r.auto.read} tokens, but the first ${needed} messages (${expected} tokens) match the request before\n${log.join(' ')}`);
					autoChecked++;
				}
				if (API === 'anthropic' && usages[i] && usages[i - 1]) {
					// What the request before cached must be read back, apart from its newest message and a stamped one.
					const wrote = usages[i - 1].total - usages[i - 1].usage.input_tokens;
					const miss = Math.max(0, wrote - usages[i].usage.cache_read_input_tokens);
					if (miss > 0) { lost += miss; lostRequests++; lostWorst = Math.max(lostWorst, miss); }
					const slack = 2500 + (seed % 3 === 0 ? 2500 : 0);
					assert.ok(miss <= slack, `${where}: the cache read ${usages[i].usage.cache_read_input_tokens} of the ${wrote} tokens cached by the request before\n${log.join(' ')}`);
				}
			} else breaks++;
		}
		prev = v;
	}
	if (process.env.DUMP && API === 'anthropic') for (const [i, r] of requests.entries()) { if (i > Number(process.env.DUMP)) break; console.error(`--- request ${i + 1} tags=${r.tags.join(',')} compaction=${r.compaction}`); blocksOf(r).forEach((b, j) => { if (j >= 9) console.error(j, b.control ? '[BP]' : '    ', b.text.slice(0, 110).replace(/\n/g, ' ')); }); }
	if (process.env.SHOW) for (const u of usages) console.error(u.total, JSON.stringify(u.breakpoints), u.usage.cache_read_input_tokens, u.usage.cache_creation_input_tokens, u.usage.input_tokens);
	const summary = { passed: true, api: API, autoChecked, auditChecked, continued, full, audits, lostTokens: lost, lostRequests, lostWorst, seed, requests: requests.length, checked, sizeResets, allowedBreaks: breaks, ops: log.map(x => x.split(":")[1]).reduce((n, k) => ({ ...n, [k]: (n[k] ?? 0) + 1 }), {}) };
	await session.dispose?.();
	server.closeAllConnections?.();
	server.close();
	fs.rmSync(cwd, { recursive: true, force: true });
	return summary;

}

const spec = process.argv[2] ?? '1';
const steps = Number(process.argv[3] ?? 25);
const seeds = spec.includes('-') ? Array.from({ length: Number(spec.split('-')[1]) - Number(spec.split('-')[0]) + 1 }, (_, i) => Number(spec.split('-')[0]) + i) : spec.split(',').map(Number);
const results = [];
for (const seed of seeds) results.push(await walk(seed, steps));
console.log(JSON.stringify(seeds.length === 1 && !spec.includes('-') && !spec.includes(',') ? results[0] : results));
process.exit(0);
