/**
 * Two real SDK sessions in one process and one project, taking turns through goals,
 * pauses, tasks and tool loops. Each session's requests must keep starting with its own
 * previous request, whatever the other one does in between.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { createAgentSession, DefaultResourceLoader, ModelRuntime, SessionManager, SettingsManager } from '@earendil-works/pi-coding-agent';
import goalExtension from './eager-goal-extension.ts';
import { settleIdle, trackShortTimers } from './settle.mjs';

const seed = Number(process.argv[2] ?? 1);
let a = seed >>> 0;
const rand = () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
const pick = items => items[Math.floor(rand() * items.length)];

const cwd = fs.mkdtempSync(path.join(os.tmpdir(), 'prefix-two-'));
fs.mkdirSync(path.join(cwd, '.pi'));
fs.writeFileSync(path.join(cwd, 'sample.txt'), 'hello');
fs.writeFileSync(path.join(cwd, '.pi', 'pi-goal-x-settings.json'), JSON.stringify({ maxAutonomousRuns: 20, disabled: true }));
process.env.PI_GOAL_GLOBAL_SETTINGS_FILE = path.join(cwd, 'absent-global');

const requests = [];
const queues = { one: [], two: [] };
const read = ['read', { path: 'sample.txt' }];
const server = http.createServer(async (req, res) => {
	let body = ''; for await (const chunk of req) body += chunk;
	const parsed = JSON.parse(body);
	requests.push(parsed);
	const call = queues[parsed.model === 'one' ? 'one' : 'two'].shift();
	res.writeHead(200, { 'content-type': 'text/event-stream' });
	const emit = (delta, finish_reason = null) => res.write(`data: ${JSON.stringify({ id: 'f', object: 'chat.completion.chunk', created: 1, model: parsed.model, choices: [{ index: 0, delta, finish_reason }], ...(finish_reason ? { usage: { prompt_tokens: 100, completion_tokens: 10, total_tokens: 110 } } : {}) })}\n\n`);
	if (call) { emit({ role: 'assistant', tool_calls: [{ index: 0, id: `call_${requests.length}`, type: 'function', function: { name: call[0], arguments: JSON.stringify(call[1]) } }] }); emit({}, 'tool_calls'); }
	else { emit({ role: 'assistant', content: `Step ${requests.length} done.` }); emit({}, 'stop'); }
	res.end('data: [DONE]\n\n');
});
await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
const runtime = await ModelRuntime.create({ authPath: path.join(cwd, 'auth'), modelsPath: null, allowModelNetwork: false, refreshOnCreate: false });
const model = id => ({ id, name: id, reasoning: false, input: ['text'], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 200000, maxTokens: 512 });
runtime.registerProvider('fixture', { baseUrl: `http://127.0.0.1:${server.address().port}/v1`, api: 'openai-completions', apiKey: 'fixture', models: [model('one'), model('two')] });

async function open(name, modelId) {
	const holder = { name, modelId };
	const loader = new DefaultResourceLoader({ cwd, agentDir: cwd, noExtensions: true, noSkills: true, noThemes: true, noPromptTemplates: true, noContextFiles: true, extensionFactories: [pi => { goalExtension(pi); holder.core = pi._goalCore; }] });
	await loader.reload();
	({ session: holder.session } = await createAgentSession({ cwd, agentDir: cwd, modelRuntime: runtime, model: runtime.getModel('fixture', modelId), resourceLoader: loader, sessionManager: SessionManager.create(cwd, path.join(cwd, `sessions-${name}`)), settingsManager: SettingsManager.inMemory({ retry: { enabled: false }, compaction: { enabled: false } }) }));
	await holder.session.bindExtensions({});
	return holder;
}
// The second session opens part-way, while the first one has blocks in its history.
const sessions = [await open('one', 'one')];
// Quiet means neither session is busy and no request has arrived.
const busy = { get isStreaming() { return sessions.some(s => s.session.isStreaming); }, get isCompacting() { return false; } };
const shortTimers = trackShortTimers();
const quiet = () => settleIdle(() => busy, requests, shortTimers);
const log = [];
for (let step = 0; step < 18; step++) {
	if (step === 6) sessions.push(await open('two', 'two'));
	const s = pick(sessions);
	const action = pick(['prompt', 'prompt', 'goal', 'pause', 'resume', 'tasks', 'complete']);
	log.push(`${step}:${s.name}:${action}`);
	const ctx = s.session.extensionRunner.createContext();
	const queue = queues[s.name];
	try {
		if (action === 'prompt') { queue.push(read); await s.session.prompt(`question ${step}`); }
		else if (action === 'goal') s.core.lifecycle.create({ objective: `Goal ${s.name} ${step}.`, autoContinue: false, sisyphus: false }, ctx);
		else if (action === 'pause') s.core.lifecycle.pause(ctx);
		else if (action === 'resume') s.core.scheduler.resume(ctx);
		else if (action === 'tasks' && s.core.state.goal) {
			s.core.goalService.apply(ctx, { mutate: g => ({ ...g, taskList: { tasks: [{ id: 'a', title: 'Task A', status: 'pending' }], blockCompletion: false, proposedAt: new Date().toISOString() } }) });
			queue.push(['update_goal_task', { task_id: 'a', status: 'complete', evidence: 'ok' }], read);
			await s.session.prompt(`work on tasks ${step}`);
		} else if (action === 'complete' && s.core.state.goal) { queue.push(['update_goal', { status: 'complete', completion_summary: 'done' }]); await s.session.prompt(`finish ${step}`); }
	} catch (error) { if (!/Wait for|cancel/i.test(String(error))) throw new Error(`seed ${seed} step ${step}: ${error?.stack ?? error}\n${log.join(' ')}`, { cause: error }); }
	await quiet();
}
await quiet();

let checked = 0;
for (const name of ['one', 'two']) {
	let prev;
	for (const [i, r] of requests.filter(x => x.model === name).entries()) {
		const msgs = r.messages.filter(m => m.role !== 'system').map(m => JSON.stringify(m));
		const tools = JSON.stringify(r.tools);
		if (prev) {
			let shared = 0;
			while (shared < Math.min(prev.msgs.length, msgs.length) && prev.msgs[shared] === msgs[shared]) shared++;
			assert.equal(tools, prev.tools, `seed ${seed} ${name} request ${i + 1}: the tool list changed`);
			assert.ok(shared >= prev.msgs.length - 1, `seed ${seed} ${name} request ${i + 1} stopped matching its own previous request at message ${shared} of ${prev.msgs.length}: ${prev.msgs[shared]?.slice(0, 160)}\n${log.join(' ')}`);
			checked++;
		}
		prev = { msgs, tools };
	}
}
console.log(JSON.stringify({ passed: true, seed, requests: requests.length, checked }));
process.exit(0);
