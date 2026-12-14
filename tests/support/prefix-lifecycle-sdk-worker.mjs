/**
 * Drive a real SDK session through a goal's whole life (create, work, pause,
 * resume, a settings change, completion, a second goal) against a local fake
 * provider, and check that each request is a prefix of the next one. Only the
 * request-only last block may differ. A break here is a prompt-cache miss.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import goalExtension from './eager-goal-extension.ts';
import { settleIdle, trackShortTimers } from './settle.mjs';

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'prefix-probe-'));
fs.mkdirSync(path.join(cwd, '.pi'));
fs.writeFileSync(path.join(cwd, 'sample.txt'), 'hello');
fs.writeFileSync(path.join(cwd, '.pi', 'pi-goal-x-settings.json'), JSON.stringify({ maxAutonomousRuns: 20, disabled: true }));
process.env.PI_GOAL_GLOBAL_SETTINGS_FILE = path.join(cwd, 'absent-global');
let stampN = 0;
let core, session, piApi, compacting = false;
const API = process.env.API ?? 'openai';
const requests = [];
function anthropicReply(res, call) {
	res.writeHead(200, { 'content-type': 'text/event-stream' });
	const ev = (type, data) => res.write(`event: ${type}\ndata: ${JSON.stringify({ type, ...data })}\n\n`);
	ev('message_start', { message: { id: `m${requests.length}`, type: 'message', role: 'assistant', model: 'fixture', content: [], stop_reason: null, usage: { input_tokens: 100, output_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 } } });
	let i = 0;
	if (process.env.THINK) {
		ev('content_block_start', { index: i, content_block: { type: 'thinking', thinking: '', signature: '' } });
		ev('content_block_delta', { index: i, delta: { type: 'thinking_delta', thinking: `Thinking about step ${requests.length}.` } });
		ev('content_block_delta', { index: i, delta: { type: 'signature_delta', signature: `sig${requests.length}` } });
		ev('content_block_stop', { index: i++ });
	}
	if (call) {
		ev('content_block_start', { index: i, content_block: { type: 'tool_use', id: `toolu_${requests.length}`, name: call[0], input: {} } });
		ev('content_block_delta', { index: i, delta: { type: 'input_json_delta', partial_json: JSON.stringify(call[1]) } });
		ev('content_block_stop', { index: i });
		ev('message_delta', { delta: { stop_reason: 'tool_use' }, usage: { output_tokens: 10 } });
	} else {
		ev('content_block_start', { index: i, content_block: { type: 'text', text: '' } });
		ev('content_block_delta', { index: i, delta: { type: 'text_delta', text: `Step ${requests.length} done.` } });
		ev('content_block_stop', { index: i });
		ev('message_delta', { delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 10 } });
	}
	ev('message_stop', {});
	res.end();
}
const shortTimers = trackShortTimers();
const quiet = () => settleIdle(() => session, requests, shortTimers);
const read = ['read', { path: 'sample.txt' }];
// The next requests answer with these tool calls, in order; after that the fake model just replies with text.
let compactedAt = -1;
const queue = [['create_goal', { objective: 'First goal.' }], read, read];
const server = http.createServer(async (req, res) => {
	let body = ''; for await (const chunk of req) body += chunk;
	requests.push({ ...JSON.parse(body), compaction: compacting });
	const call = queue.shift();
	if (API === 'anthropic') return anthropicReply(res, call);
	res.writeHead(200, { 'content-type': 'text/event-stream' });
	const emit = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({ id: 'f', object: 'chat.completion.chunk', created: 1, model: 'fixture', choices: [{ index: 0, delta, finish_reason }], ...(finish_reason ? { usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } } : {}) })}\n\n`);
	if (call) {
		emit({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: { name: call[0], arguments: JSON.stringify(call[1]) } }] });
		emit({}, 'tool_calls');
	} else { emit({ role: 'assistant', content: `Step ${requests.length} done.` }); emit({}, 'stop'); }
	res.end('data: [DONE]\n\n');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const manager = SessionManager.create(cwd, path.join(cwd, 'sessions'));
const runtime = await ModelRuntime.create({ authPath: path.join(cwd, 'auth'), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
runtime.registerProvider('fixture', { baseUrl: API === 'anthropic' ? `http://127.0.0.1:${server.address().port}` : `http://127.0.0.1:${server.address().port}/v1`, api: API === 'anthropic' ? 'anthropic-messages' : 'openai-completions', apiKey: 'fixture', models: [{ id: 'fixture', name: 'fixture', reasoning: !!process.env.THINK, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200000, maxTokens: 512 }] });
async function openSession(sessionManager) {
	const loader = new DefaultResourceLoader({ cwd, agentDir: cwd, noExtensions: true, noSkills: true, noThemes: true, noPromptTemplates: true, noContextFiles: true, extensionFactories: [pi => {
		// Another extension that adds a note to the newest message on every request, as some do.
		// Pi runs its handler before the goal extension's.
		if (process.env.DECORATE) pi.on('context', e => {
			const m = e.messages.at(-1);
			const blocks = typeof m?.content === 'string' ? [{ type: 'text', text: m.content }] : Array.isArray(m?.content) ? m.content : null;
			if (!blocks || blocks.at(-1)?.type !== 'text') return;
			const note = ` [stamp ${stampN++}]`;
			return { messages: [...e.messages.slice(0, -1), { ...m, content: [...blocks.slice(0, -1), { ...blocks.at(-1), text: blocks.at(-1).text + note }] }] };
		});
		goalExtension(pi); piApi = pi; core = pi._goalCore; }] });
	await loader.reload();
	({ session } = await createAgentSession({ cwd, agentDir: cwd, modelRuntime: runtime, model: runtime.getModel('fixture', 'fixture'), resourceLoader: loader, sessionManager, settingsManager: SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false, keepRecentTokens: 1, reserveTokens: 512 } }) }));
	await session.bindExtensions({});
}
await openSession(manager);
const steps = ['Please start a persistent goal.', '@wait', '@tasks', 'Work through the tasks.', '@wait', '@pause', '@wait', '@resume', '@pause', 'a question while paused', '@resume', '@pause', 'a question while paused', '@resume', '@pause', 'a question while paused', '@resume', '@pause', 'a question while paused', '@resume', '@pause', 'a question while paused', '@resume', '@pause', 'a question while paused', '@resume', '@pause', 'a question while paused', '@resume', '@pause', 'a question while paused', '@resume', '@settings:{"maxAutonomousRuns":9,"disabled":true}', '@wait', '@compact', '@wait', 'one more question after compaction', '@wait', '@complete', '@wait', 'Thanks, what was in the file?', '@wait', '@new:Second goal.', '@wait', 'work on second goal', '@new:Third goal, changed course.', '@wait', 'work on third goal'];
for (const step of steps) {
	if (step === '@tasks') {
		const ctx = session.extensionRunner.createContext();
		core.goalService.apply(ctx, { mutate: g => ({ ...g, taskList: { tasks: [{ id: 'a', title: 'Task A', status: 'pending' }, { id: 'b', title: 'Task B', status: 'pending' }, { id: 'c', title: 'Task C', status: 'pending' }], blockCompletion: false, proposedAt: new Date().toISOString() } }) });
		for (const id of ['a', 'b', 'c']) queue.push(['update_goal_task', { task_id: id, status: 'in_progress' }], read, ['update_goal_task', { task_id: id, status: 'complete', evidence: 'verified ' + id }], read);
		continue;
	}
	if (step === '@pause') { core.lifecycle.pause(session.extensionRunner.createContext()); continue; }
	if (step === '@resume') { core.scheduler.resume(session.extensionRunner.createContext()); await quiet(); continue; }
	if (step.startsWith('@new:')) { core.lifecycle.create({ objective: step.slice(5), autoContinue: true, sisyphus: false }, session.extensionRunner.createContext()); await quiet(); continue; }
	if (step.startsWith('@settings:')) { fs.writeFileSync(path.join(cwd, '.pi', 'pi-goal-x-settings.json'), step.slice(10)); await quiet(); continue; }
	if (step === '@complete') { queue.push(['update_goal', { status: 'complete', completion_summary: 'done' }]); await session.prompt('Finish the goal now.'); continue; }
	if (step === '@compact') {
		// Compaction rewrites history on purpose, so the request after it may start over.
		manager.appendMessage({ role: 'user', content: [{ type: 'text', text: 'Keep the latest state.' }], timestamp: Date.now() });
		compacting = true;
		try { await session.compact('Summarize the fixture state.'); } finally { compacting = false; }
		compactedAt = requests.length;
		continue;
	}
	if (step === '@wait') { await quiet(); continue; }
	if (step === '@wake') { const w = core.state.goal?.scheduler?.wait; piApi.events.emit('pi-goal:wake', { goalId: core.state.goal.id, waitToken: w?.token }); await quiet(); continue; }
	await session.prompt(step);
}
await quiet();
// A new process: nothing retained in memory, the same session file reopened.
await session.dispose?.();
delete globalThis[Symbol.for('pi-goal-x.liveRetention')];
await openSession(SessionManager.open(manager.getSessionFile()));
await session.prompt('Back after a restart.');
await quiet();
if (process.env.DECORATE) {
	// The edited message changes the cache from that message on, whatever the goal extension does.
	// The goal blocks must not add to that by moving: the first one keeps its place except across
	// the compaction and the restart, which rewrite the history.
	const firstBlock = r => r.messages.findIndex(m => JSON.stringify(m).includes('PI GOAL '));
	let moves = 0, lastAt = -1;
	for (const r of requests) {
		if (r.compaction) continue;
		const at = firstBlock(r);
		if (lastAt >= 0 && at !== lastAt) moves++;
		if (at >= 0) lastAt = at;
	}
	assert.ok(moves <= 2, `the goal blocks moved ${moves} times while another extension edited the newest message`);
	console.log(JSON.stringify({ passed: true, requests: requests.length, breaks: 0, moves }));
	await session.dispose?.(); server.close(); process.exit(0);
}
const view = r => ({ tools: JSON.stringify(r.tools), system: JSON.stringify(r.messages.filter(m => m.role === 'system')), msgs: r.messages.filter(m => m.role !== 'system').map(m => JSON.stringify(m)) });
let prev, breaks = 0;
if (API === 'anthropic') {
	// Anthropic caches by block prefix at each cache_control marker, looking back up to 20 blocks.
	// Simulate that on the real payloads and bound how many blocks each request misses.
	const strip = b => { const c = { ...b }; delete c.cache_control; return c; };
	const flatten = r => {
		const out = [];
		for (const t of r.tools ?? []) out.push({ v: JSON.stringify(strip(t)), mark: !!t.cache_control });
		for (const s of Array.isArray(r.system) ? r.system : r.system ? [{ text: r.system }] : []) out.push({ v: JSON.stringify(strip(s)), mark: !!s.cache_control });
		for (const m of r.messages) for (const b of typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : m.content) out.push({ v: JSON.stringify(strip(b)), mark: !!b.cache_control });
		return out;
	};
	const written = new Set();
	let worst = 0;
	for (const [i, r] of requests.entries()) {
		if (r.compaction) continue;
		const blocks = flatten(r);
		const hashes = []; const acc = crypto.createHash('sha1');
		for (const b of blocks) { acc.update(b.v + '\n'); hashes.push(acc.copy().digest('hex')); }
		const marks = blocks.flatMap((b, k) => b.mark ? [k] : []);
		assert.ok(marks.length <= 4, `request ${i + 1}: more than four cache breakpoints`);
		let hit = -1;
		for (const m of marks) for (let q = m; q >= Math.max(0, m - 19); q--) if (written.has(hashes[q])) hit = Math.max(hit, q);
		for (const m of marks) written.add(hashes[m]);
		const missed = blocks.length - (hit + 1);
		if (i > 0 && i !== compactedAt) { worst = Math.max(worst, missed); assert.ok(missed <= 8, `request ${i + 1} read only ${hit + 1} of ${blocks.length} blocks from cache`); }
	}
	console.log(JSON.stringify({ passed: true, requests: requests.length, breaks: 0, worstMissedBlocks: worst }));
	await session.dispose?.(); server.close(); process.exit(0);
}
for (const [i, r] of requests.entries()) {
	if (r.compaction) continue;
	const v = view(r);
	if (prev && i !== compactedAt) {
		let shared = 0;
		while (shared < Math.min(prev.msgs.length, v.msgs.length) && prev.msgs[shared] === v.msgs[shared]) shared++;
		assert.equal(v.tools, prev.tools, `request ${i + 1}: the tool list changed`);
		assert.equal(v.system, prev.system, `request ${i + 1}: the system prompt changed`);
		// The last block of a request is request-only text and may differ.
		assert.ok(shared >= prev.msgs.length - 1, `request ${i + 1} stopped matching request ${i} at message ${shared} of ${prev.msgs.length}: ${prev.msgs[shared]?.slice(0, 120)}`);
		breaks += shared < prev.msgs.length - 1 ? 1 : 0;
	}
	prev = v;
}
const text = JSON.stringify(requests.at(-1).messages);
assert.ok(text.includes('PI GOAL ENDED'), 'the end of the first goal is stated');
assert.ok(text.includes('Second goal.'), 'the second goal reached the model');
if (!String(core.state.goal?.objective).includes("Third goal")) throw new Error("goal switch did not happen: " + core.state.goal?.objective);
console.log(JSON.stringify({ passed: true, requests: requests.length, breaks }));
await session.dispose?.();
server.close();
process.exit(0);
